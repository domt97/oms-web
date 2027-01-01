import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createHttpClient } from './http/client';
import { createCustomerOrderAdapter, type CustomerOrderResponse } from './http/orders/customerOrdersService';

const dto: CustomerOrderResponse = {
  id: 'o1', customerId: 'u1', orderNumber: 'Q1-270101-001', checkoutId: 'k1', merchantId: 'm1', storeId: 's1', storeName: 'Shop', status: 'PLACED', reason: null, placedAt: '2027-01-01T03:00:00Z',
  acceptDueAt: null, acceptedAt: null, promisedReadyAt: null, cancelledAt: null, canCancel: true, currency: 'VND', itemsTotal: 90000, deliveryFee: 25000, total: 115000,
  lines: [{ sku: 'PHO-1', productName: 'Phở bò', skuName: null, quantity: 2, unitPrice: 45000, lineTotal: 90000, note: 'ít hành' }],
};
const delivery = { recipientName: 'Lan', phone: '0900000000', line1: '1 Lê Lợi', line2: null, ward: 'Bến Nghé', district: null, city: 'Thành phố Hồ Chí Minh', postalCode: null, country: 'VN' };

function setup(status: number, body: unknown) {
  const calls: string[] = [];
  const users: Array<string | null> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method} ${input}${init?.body ? ` ${init.body}` : ''}`);
    users.push(new Headers(init?.headers).get('X-Expected-User'));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  let changed = 0;
  return { calls, users, changed: () => changed, orders: createCustomerOrderAdapter(createHttpClient({ fetchImpl, sleep: async () => {} }), () => changed++) };
}

describe("the customer's own orders", () => {
  it('lists 10 a page with the cursor; what the server leaves open is missing, not null', async () => {
    const t = setup(200, { customerId: 'u1', orders: [dto], nextCursor: 'c 1', serverTime: '2027-01-01T03:01:00Z' });
    const page = await t.orders.list('u1');
    await t.orders.list('u1', page.next);
    assert.deepEqual(t.calls, ['GET /v1/order/me/orders?pageSize=10', 'GET /v1/order/me/orders?pageSize=10&after=c+1']);
    const [o] = page.items;
    assert.deepEqual([o.orderNumber, o.reason, o.acceptDueAt, o.acceptedAt, o.cancelledAt, o.delivery], ['Q1-270101-001', undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual([o.lines[0].skuName, o.lines[0].note, o.total], [undefined, 'ít hành', 115000]);
  });
  it('the last page has no cursor; an old order has no fee, total or shop name', async () => {
    const t = setup(200, { customerId: 'u1', orders: [{ ...dto, storeName: null, deliveryFee: null, total: null }], nextCursor: null, serverTime: 'x' });
    const page = await t.orders.list('u1');
    assert.deepEqual([page.next, page.items[0].storeName, page.items[0].deliveryFee, page.items[0].total], [undefined, undefined, undefined, undefined]);
  });
  it('one order has the address without its empty parts', async () => {
    const t = setup(200, { ...dto, delivery });
    const o = await t.orders.get('u1', 'o1');
    assert.deepEqual(t.calls, ['GET /v1/order/me/orders/o1']);
    assert.deepEqual(o.delivery, { recipientName: 'Lan', phone: '0900000000', address: ['1 Lê Lợi', 'Bến Nghé', 'Thành phố Hồ Chí Minh', 'VN'] });
  });
  it('cancels without a body, for the user the page shows', async () => {
    const t = setup(200, { ...dto, status: 'CANCELLED', reason: 'CUSTOMER_CANCELLED', canCancel: false, delivery });
    assert.equal((await t.orders.cancel('u1', 'o1')).status, 'CANCELLED');
    assert.deepEqual([t.calls, t.users], [['POST /v1/order/me/orders/o1/cancel'], ['u1']]);
  });
  it("another user's answer is never given", async () => {
    const mine = setup(200, { ...dto, customerId: 'u2', delivery });
    const list = setup(200, { customerId: 'u2', orders: [dto], nextCursor: null, serverTime: 'x' });
    for (const call of [() => mine.orders.get('u1', 'o1'), () => mine.orders.cancel('u1', 'o1'), () => list.orders.list('u1')])
      await assert.rejects(call, (e: AppError) => e.code === 'SIGNED_IN_USER_CHANGED');
    assert.deepEqual([mine.changed(), list.changed()], [2, 1]);
  });
  it('a busy service did nothing; any other failure of a cancel is not known', async () => {
    await assert.rejects(setup(503, { status: 503, code: 'ORDER_BUSY' }).orders.cancel('u1', 'o1'), (e: AppError) => !e.outcomeUnknown);
    await assert.rejects(setup(500, { status: 500 }).orders.cancel('u1', 'o1'), (e: AppError) => e.outcomeUnknown === true);
  });
});
