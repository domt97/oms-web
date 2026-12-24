import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createHttpClient, OUTCOME_UNKNOWN_MESSAGE, SEND_AGAIN_MESSAGE } from './http/client';
import { createInventoryAdapter, createShopperStockAdapter } from './http/inventory/inventoryService';

const inventory = { id: 'i1', productId: 'p1', sku: 'K', merchantId: 'm1', storeId: 's1', quantity: 12, reservedQuantity: 2, availableQuantity: 10, status: 'ACTIVE', updatedAt: '2026-12-24T03:00:00Z' };
const movement = { id: 7, inventoryId: 'i1', type: 'RECEIVE', quantity: 10, reason: null, createdAt: '2026-12-24T03:00:00Z' };
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });

function setup(...answers: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ line: string; key: string | null; body?: string }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ line: `${init?.method} ${input}`, key: new Headers(init?.headers).get('Idempotency-Key'), body: init?.body as string | undefined });
    return answers[Math.min(calls.length, answers.length) - 1]();
  }) as typeof fetch;
  let token = 't1';
  const csrf = {
    current: () => token,
    renew: async () => {
      token = 't2';
    },
  };
  const session = { currentUserId: () => 'u1', senderNow: async () => 'same' as const };
  const http = createHttpClient({ fetchImpl, csrf, session });
  return { calls, stock: createInventoryAdapter(http), shopper: createShopperStockAdapter(http) };
}
const S = '/v1/inventory/merchants/m1/stores/s1';
const change = { type: 'RECEIVE', quantity: 10, reason: 'batch' } as const;

describe('a store\'s stock (seller)', () => {
  it('reads and adjusts on the store-scoped paths; only the adjustment has a key', async () => {
    const t = setup(json(200, [inventory]), json(200, inventory));
    assert.equal((await t.stock.byProduct('m1', 's1', 'p1'))[0].availableQuantity, 10);
    assert.equal((await t.stock.adjust('m1', 's1', 'i1', change, 'key-1')).quantity, 12);
    assert.deepEqual(t.calls, [
      { line: `GET ${S}/products/p1/inventories`, key: null, body: undefined },
      { line: `POST ${S}/inventories/i1/stock-adjustments`, key: 'key-1', body: '{"movementType":"RECEIVE","quantity":10,"reason":"batch","referenceType":"MANUAL"}' },
    ]);
  });
  it('no record is an empty list; a 404 is an error (no access to the store)', async () => {
    assert.deepEqual(await setup(json(200, [])).stock.byProduct('m1', 's1', 'p1'), []);
    await assert.rejects(setup(json(404, { status: 404, error: 'x' })).stock.byProduct('m1', 's1', 'p1'), (e: AppError) => e.isNotFound);
  });
  it('pages the history; a null cursor is the end', async () => {
    const t = setup(json(200, { items: [movement], nextCursor: 'c1' }), json(200, { items: [], nextCursor: null }));
    const first = await t.stock.movements('m1', 's1', 'i1');
    const last = await t.stock.movements('m1', 's1', 'i1', first.next);
    assert.deepEqual(t.calls.map((c) => c.line), [`GET ${S}/inventories/i1/stock-movements?pageSize=20`, `GET ${S}/inventories/i1/stock-movements?pageSize=20&after=c1`]);
    assert.deepEqual([first.items[0].id, last.next], [7, undefined]);
  });
  it('a repeat after a refused CSRF token or a renewed session has the same key', async () => {
    for (const [status, code] of [[403, 'CSRF_INVALID'], [401, 'UNAUTHENTICATED']] as const) {
      const t = setup(json(status, { status, error: 'x', code }), json(200, inventory));
      await t.stock.adjust('m1', 's1', 'i1', change, 'key-1');
      assert.deepEqual(t.calls.map((c) => c.key), ['key-1', 'key-1']);
    }
  });
  it('a 200 that is not this inventory (a proxy\'s page, nothing) does not count as saved', async () => {
    for (const body of ['<html></html>', '', '{}', JSON.stringify({ ...inventory, id: 'other' })]) {
      const t = setup(() => new Response(body, { status: 200 }));
      await assert.rejects(t.stock.adjust('m1', 's1', 'i1', change, 'key-1'), (e: AppError) => e.outcomeUnknown && e.message.includes(SEND_AGAIN_MESSAGE));
    }
  });
  it('no clear answer: unknown outcome, never "check before you try again" or "nothing was saved"; not sent again by itself', async () => {
    for (const a of [() => Promise.reject(new TypeError('down')), json(504, { code: 'GATEWAY_TIMEOUT' }), json(503, { code: 'STOCK_BUSY' }), json(500, {})]) {
      const t = setup(a);
      await assert.rejects(
        t.stock.adjust('m1', 's1', 'i1', change, 'key-1'),
        (e: AppError) => e.outcomeUnknown && e.message.includes(SEND_AGAIN_MESSAGE) && !e.message.includes(OUTCOME_UNKNOWN_MESSAGE) && !/nothing was/i.test(e.message),
      );
      assert.equal(t.calls.length, 1);
    }
  });
});

describe('stock for shoppers', () => {
  it('stays on the anonymous path, the only one the gateway opens without a session', async () => {
    const t = setup(json(200, [inventory]));
    await t.shopper.byProduct('p1');
    assert.deepEqual(t.calls.map((c) => c.line), ['GET /v1/inventory/inventories/products/p1']);
  });
});
