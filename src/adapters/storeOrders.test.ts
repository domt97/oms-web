import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createHttpClient } from './http/client';
import { createStoreOrderAdapter, type StoreOrderResponse } from './http/orders/ordersService';

const dto: StoreOrderResponse = {
  id: 'o1', orderNumber: 'Q1-261223-001', status: 'PLACED', placedAt: '2026-12-23T03:00:00Z', confirmedAt: '2026-12-23T03:00:01Z', acceptDueAt: '2026-12-23T03:05:01Z',
  acceptedAt: null, promisedReadyAt: null, rejectReason: null, currency: 'VND', itemsTotal: 90000, deliveryFee: null,
  lines: [{ sku: 'PHO-1', productName: 'Phở bò', skuName: null, quantity: 2, unitPrice: 45000, lineTotal: 90000, note: null }],
};

function setup(answer: () => Response) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method} ${input}${init?.body ? ` ${init.body}` : ''}`);
    return answer();
  }) as typeof fetch;
  return { calls, orders: createStoreOrderAdapter(createHttpClient({ fetchImpl, sleep: async () => {} })) };
}
const json = (status: number, body: unknown, headers?: Record<string, string>) => () => new Response(JSON.stringify(body), { status, headers });

describe('store orders', () => {
  it('lists one status, 50 a page, with the cursor and the server clock', async () => {
    const t = setup(json(200, { items: [dto], nextCursor: 'c 1', serverTime: '2026-12-23T03:01:00Z' }));
    const page = await t.orders.list('m1', 's1', 'PLACED');
    await t.orders.list('m1', 's1', 'REJECTED', page.next);
    assert.deepEqual(t.calls, ['GET /v1/order/merchants/m1/stores/s1/orders?status=PLACED&pageSize=50', 'GET /v1/order/merchants/m1/stores/s1/orders?status=REJECTED&pageSize=50&after=c+1']);
    assert.deepEqual([page.next, page.serverTime], ['c 1', '2026-12-23T03:01:00Z']);
    assert.deepEqual(page.items[0], {
      id: 'o1', orderNumber: 'Q1-261223-001', status: 'PLACED', placedAt: dto.placedAt, acceptDueAt: dto.acceptDueAt, acceptedAt: undefined, promisedReadyAt: undefined,
      rejectReason: undefined, currency: 'VND', itemsTotal: 90000,
      lines: [{ sku: 'PHO-1', productName: 'Phở bò', skuName: undefined, quantity: 2, unitPrice: 45000, lineTotal: 90000, note: undefined }],
    });
  });
  it('carries the note of each item, as it was written', async () => {
    const line = dto.lines[0]!;
    const t = setup(json(200, { ...dto, lines: [{ ...line, note: 'ít đá, <b>không</b> hành' }, { ...line, sku: 'PHO-2' }] }));
    const order = await t.orders.get('m1', 's1', 'o1');
    assert.deepEqual(order.lines.map((l) => l.note), ['ít đá, <b>không</b> hành', undefined]);
  });
  it('reads, accepts and rejects one order', async () => {
    const t = setup(json(200, dto));
    await t.orders.get('m1', 's1', 'o1');
    await t.orders.accept('m1', 's1', 'o1');
    await t.orders.reject('m1', 's1', 'o1', 'TOO_BUSY');
    const o = '/v1/order/merchants/m1/stores/s1/orders/o1';
    assert.deepEqual(t.calls, [`GET ${o}`, `POST ${o}/accept`, `POST ${o}/reject {"reason":"TOO_BUSY"}`]);
  });
  it('a 500 on an accept: not clear what happened, with the request id', async () => {
    const t = setup(json(500, { status: 500, error: 'x' }));
    await assert.rejects(t.orders.accept('m1', 's1', 'o1'), (e: AppError) => e.outcomeUnknown && /^\S{8}$/.test(e.requestId ?? ''));
  });
  it('ORDER_BUSY on an accept: not sent again by itself, nothing was saved', async () => {
    const t = setup(json(503, { status: 503, error: 'Busy', code: 'ORDER_BUSY' }, { 'Retry-After': '1' }));
    await assert.rejects(t.orders.accept('m1', 's1', 'o1'), (e: AppError) => e.code === 'ORDER_BUSY' && !e.outcomeUnknown);
    assert.equal(t.calls.length, 1);
  });
});
