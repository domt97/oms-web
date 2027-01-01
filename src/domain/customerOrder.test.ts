import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cancelOrder, customerOrderError, endedText, orderBadge, orderSteps, readyBy, watchOrdersMs, withNewest, withOlder, type CustomerOrder } from './customerOrder';
import { AppError } from './errors';

const order = (over: Partial<CustomerOrder> = {}): CustomerOrder => ({
  id: 'o1', orderNumber: 'Q1-270101-001', merchantId: 'm1', storeId: 's1', storeName: 'Shop', status: 'PLACED', placedAt: '2027-01-01T03:00:00Z', canCancel: true, currency: 'VND', itemsTotal: 90000, deliveryFee: 25000, total: 115000, lines: [], ...over,
});
const accepted = order({ status: 'ACCEPTED', acceptedAt: '2027-01-01T03:02:00Z', promisedReadyAt: '2027-01-01T03:22:00Z', canCancel: false });
const cancelled = order({ status: 'CANCELLED', reason: 'CUSTOMER_CANCELLED', cancelledAt: '2027-01-01T03:01:00Z', canCancel: false });
const rejected = order({ status: 'REJECTED', reason: 'TOO_BUSY', canCancel: false });

describe('what the customer reads about an order', () => {
  it('why it did not work out, for each reason', () => {
    const text = (status: CustomerOrder['status'], reason?: string) => endedText({ status, reason });
    assert.equal(text('REJECTED', 'OUT_OF_STOCK'), 'The shop ran out of an item.');
    assert.equal(text('REJECTED', 'TOO_BUSY'), 'The shop is too busy right now.');
    assert.equal(text('REJECTED', 'STORE_CLOSING'), 'The shop is closing.');
    assert.equal(text('REJECTED', 'OTHER'), 'The shop could not take this order.');
    assert.equal(text('REJECTED', 'ACCEPT_TIMEOUT'), 'The shop did not answer in time.');
    assert.equal(text('CANCELLED', 'STOCK_NOT_CONFIRMED'), 'The items are no longer reserved, so this order was cancelled.');
    assert.equal(text('CANCELLED', 'CUSTOMER_CANCELLED'), 'You cancelled this order.');
  });
  it('a reason that is missing or not known yet gets a general text; an order that goes on has none', () => {
    for (const reason of [undefined, 'NEW_CODE', 'toString']) {
      assert.equal(endedText({ status: 'REJECTED', reason }), 'The shop could not take this order.');
      assert.equal(endedText({ status: 'CANCELLED', reason }), 'This order was cancelled.');
    }
    assert.equal(endedText(order()), undefined);
    assert.equal(endedText(accepted), undefined);
  });
  it('a status this build does not know is shown as it is', () => {
    assert.deepEqual([orderBadge('PLACED').label, orderBadge('LOST').label, orderBadge('toString').label], ['Waiting for the shop', 'LOST', 'toString']);
  });
  it('the promised time only while it still tells something', () => {
    assert.equal(readyBy(accepted), accepted.promisedReadyAt);
    assert.equal(readyBy({ ...accepted, status: 'DELIVERING' }), undefined);
    assert.equal(readyBy({ ...accepted, promisedReadyAt: undefined }), undefined);
  });
  it('the steps that happened, with the times that are known', () => {
    const labels = (o: CustomerOrder) => orderSteps(o).map((s) => s.label);
    assert.deepEqual(labels(order()), ['Placed']);
    assert.deepEqual(orderSteps(accepted).at(-1), { label: 'Accepted by the shop', at: accepted.acceptedAt });
    assert.deepEqual(orderSteps(cancelled).at(-1), { label: 'Cancelled', at: cancelled.cancelledAt });
    assert.deepEqual(orderSteps(rejected).at(-1), { label: 'Rejected' });
    assert.deepEqual(labels({ ...accepted, status: 'DELIVERING' }), ['Placed', 'Accepted by the shop', 'On its way']);
  });
});

describe('reading again while the shop decides', () => {
  it('every 15 seconds while an order waits, for 10 minutes', () => {
    assert.equal(watchOrdersMs([accepted, order()], 0), 15_000);
    assert.equal(watchOrdersMs([order()], 10 * 60_000), undefined);
    assert.equal(watchOrdersMs([accepted, rejected, cancelled], 0), undefined);
    assert.equal(watchOrdersMs([], 0), undefined);
  });
  const ids = (l: { items: CustomerOrder[]; next?: string } | undefined) => [l?.items.map((o) => `${o.id}:${o.status}`).join(' '), l?.next];
  const page = (next: string | undefined, ...items: Array<[string, CustomerOrder['status']]>) => ({ items: items.map(([id, status]) => order({ id, status })), next });
  it('the newest page changes the orders shown, puts new ones first and keeps the older pages', () => {
    const shown = page('c2', ['o3', 'PLACED'], ['o2', 'PLACED'], ['o1', 'ACCEPTED']);
    assert.deepEqual(ids(withNewest(shown, page('x', ['o4', 'PLACED'], ['o3', 'ACCEPTED']))), ['o4:PLACED o3:ACCEPTED o2:PLACED o1:ACCEPTED', 'c2']);
  });
  it('starts anew without an order in common: there may be a gap', () => {
    assert.deepEqual(ids(withNewest(page('c1', ['o1', 'PLACED']), page('c9', ['o9', 'PLACED']))), ['o9:PLACED', 'c9']);
    assert.deepEqual(ids(withNewest(page(undefined), page('c1', ['o1', 'PLACED']))), ['o1:PLACED', 'c1']);
    assert.deepEqual(ids(withNewest(undefined, page(undefined))), ['', undefined]);
  });
  it('an older page is added once, and dropped when the list goes on somewhere else by now', () => {
    const shown = page('c1', ['o3', 'PLACED'], ['o2', 'PLACED']);
    assert.deepEqual(ids(withOlder(shown, 'c1', page(undefined, ['o2', 'PLACED'], ['o1', 'PLACED']))), ['o3:PLACED o2:PLACED o1:PLACED', undefined]);
    assert.equal(withOlder(shown, 'c0', page(undefined, ['o1', 'PLACED'])), shown);
  });
});

describe('cancel an order', () => {
  const fail = (e: AppError) => () => Promise.reject(e);
  const refused = (code: string) => new AppError(409, 'server text', [], { code });
  const lost = new AppError(0, 'x', [], { outcomeUnknown: true });
  const never = () => Promise.reject(new Error('not read'));
  it('the answer is the result; the order is not read again', async () => {
    assert.deepEqual(await cancelOrder(async () => cancelled, never), { order: cancelled, cancelled: true, text: 'You cancelled this order.' });
  });
  it('an order that had lost its stock just before says so', async () => {
    const r = await cancelOrder(async () => ({ ...cancelled, reason: 'STOCK_NOT_CONFIRMED' }), never);
    assert.match(r.text, /no longer reserved/);
  });
  it('after a refusal the order says what became of it', async () => {
    const late = await cancelOrder(fail(refused('ORDER_ACCEPTED')), async () => accepted);
    assert.deepEqual([late.cancelled, late.text], [false, 'Too late to cancel: the shop has accepted your order.']);
    const gone = await cancelOrder(fail(refused('ORDER_REJECTED')), async () => rejected);
    assert.deepEqual([gone.cancelled, gone.text], [false, 'This order had already been rejected.']);
  });
  it('a refusal is told also when the order cannot be read', async () => {
    await assert.rejects(cancelOrder(fail(refused('ORDER_ACCEPTED')), fail(lost)), /Too late to cancel/);
    await assert.rejects(cancelOrder(fail(refused('ORDER_REJECTED')), fail(lost)), /already been rejected/);
  });
  it('a lost answer: done when the order says so, else not known', async () => {
    assert.equal((await cancelOrder(fail(lost), async () => cancelled)).cancelled, true);
    for (const read of [async () => order(), fail(lost)]) await assert.rejects(cancelOrder(fail(lost), read), /not known whether.*Press again/);
  });
  it('a refusal this build does not know: the order tells', async () => {
    assert.equal((await cancelOrder(fail(refused('NEW_CODE')), async () => accepted)).cancelled, false);
    await assert.rejects(cancelOrder(fail(refused('NEW_CODE')), async () => order()), /not known whether/);
  });
  it('what surely did nothing is passed on and nothing is read: busy, no such order, no session, another user', async () => {
    for (const e of [new AppError(404, 'x'), new AppError(503, 'busy', [], { code: 'ORDER_BUSY' }), new AppError(401, 'x', [], { code: 'UNAUTHENTICATED' }), refused('SIGNED_IN_USER_CHANGED')])
      await assert.rejects(cancelOrder(fail(e), never), (x) => x === e);
    assert.match(customerOrderError(refused('SIGNED_IN_USER_CHANGED')), /Someone else has signed in/);
  });
});
