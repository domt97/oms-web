import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createCheckoutAdapter } from './http/checkout/checkoutService';
import { createHttpClient } from './http/client';

const answer = { customerId: 'u1', cartId: 'c1', version: 5, status: 'PLACED', orders: [{ orderId: 'o1', merchantId: 'm1', storeId: 's1', orderNumber: 'Q1-270101-001' }], reasons: [] };
const address = { line1: '12 Lê Lợi', line2: undefined, city: 'Hà Nội', country: 'VN' };
const start = { cartId: 'c1', version: 5, pricesDigest: 'd1', delivery: { address, recipientName: 'Lan', phone: '+84901234567' }, quotes: [{ storeId: 's1', quoteId: 'q1' }] };

function setup(status: number, body: unknown) {
  const calls: Array<{ call: string; body: unknown; user: string | null }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ call: `${init?.method} ${input}`, body: init?.body ? JSON.parse(String(init.body)) : undefined, user: new Headers(init?.headers).get('X-Expected-User') });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  let changed = 0;
  return { calls, changed: () => changed, checkout: createCheckoutAdapter(createHttpClient({ fetchImpl, sleep: async () => {} }), () => changed++) };
}

describe('the real checkout', () => {
  it('sends what was shown, for the user of the page, without empty fields', async () => {
    const t = setup(202, { ...answer, status: 'PLACING', orders: [], repeated: true });
    const c = await t.checkout.place('u1', start);
    assert.deepEqual(t.calls, [
      { call: 'POST /v1/cart/me/checkout', user: 'u1', body: { cartId: 'c1', version: 5, pricesDigest: 'd1', delivery: { address: { line1: '12 Lê Lợi', city: 'Hà Nội', country: 'VN' }, recipientName: 'Lan', phone: '+84901234567' }, quotes: [{ storeId: 's1', quoteId: 'q1' }] } },
    ]);
    assert.deepEqual([c.status, c.repeated], ['PLACING', true]);
  });
  it('the newest checkout, or none', async () => {
    const t = setup(200, answer);
    const c = await t.checkout.newest('u1');
    assert.equal(t.calls[0].call, 'GET /v1/cart/me/checkout');
    assert.deepEqual([c?.orders, c?.repeated], [[{ orderId: 'o1', storeId: 's1', orderNumber: 'Q1-270101-001' }], false]);
    assert.equal(await setup(200, { customerId: 'u1', cartId: null, version: null, status: null, orders: [], reasons: [] }).checkout.newest('u1'), undefined);
  });
  it("another user's answer is never given", async () => {
    const t = setup(200, { ...answer, customerId: 'u2' });
    for (const call of [() => t.checkout.newest('u1'), () => t.checkout.place('u1', start)]) await assert.rejects(call, (e: AppError) => e.code === 'SIGNED_IN_USER_CHANGED');
    assert.equal(t.changed(), 2);
  });
  it('asks the fees with the address and the shops only', async () => {
    const quotes = [{ storeId: 's1', quoteId: 'q1', fee: 25000, currency: 'VND' }, { storeId: 's2', code: 'DELIVERY_UNAVAILABLE' }];
    const t = setup(200, { quotes });
    const store = { merchantId: 'm1', storeId: 's1', storeName: 'not sent' };
    assert.deepEqual(await t.checkout.quotes(address, [store]), quotes);
    assert.deepEqual(t.calls[0], { call: 'POST /v1/order/me/delivery-quotes', user: null, body: { address: { line1: '12 Lê Lợi', city: 'Hà Nội', country: 'VN' }, stores: [{ merchantId: 'm1', storeId: 's1' }] } });
  });
  it('which failures of a try ordered nothing for sure', async () => {
    for (const [code, unknown] of [['CHECKOUT_NOT_OPEN', false], ['PRICE_UNKNOWN', false], ['CART_BUSY', true], [undefined, true]] as const)
      await assert.rejects(setup(503, { status: 503, code }).checkout.place('u1', start), (e: AppError) => !!e.outcomeUnknown === unknown && e.code === code, String(code));
    await assert.rejects(setup(503, { status: 503, code: 'DELIVERY_QUOTES_BUSY' }).checkout.quotes(address, []), (e: AppError) => !e.outcomeUnknown);
  });
});
