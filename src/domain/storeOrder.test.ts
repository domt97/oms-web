import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from './errors';
import { countdown, decideOrder, decisionText, rejectReasonLabel, failureTitle, resolveNote, secondsLeft, STAFF_REJECT_REASONS, storeOrdersError, withNote, type DecisionNote, type StoreOrder } from './storeOrder';

const placed: StoreOrder = { id: 'o1', orderNumber: 'Q1-261223-001', status: 'PLACED', currency: 'VND', itemsTotal: 1, lines: [] };
const accepted: StoreOrder = { ...placed, status: 'ACCEPTED' };
const rejected = (rejectReason: StoreOrder['rejectReason']): StoreOrder => ({ ...placed, status: 'REJECTED', rejectReason });
const fail = (e: AppError) => () => Promise.reject(e);
const refused = (code: string) => new AppError(409, 'server text', [], { code });
const noAnswer = new AppError(0, 'x', [], { outcomeUnknown: true });
const accept = { action: 'accept' } as const;

describe('time left to accept', () => {
  const server = '2026-12-23T03:00:00Z';
  it('counts from the server time, whatever the browser clock says', () => {
    assert.equal(secondsLeft('2026-12-23T03:05:00Z', server, 0), 300);
    assert.equal(secondsLeft('2026-12-23T03:05:00Z', server, 60_500), 240);
  });
  it('never goes below zero, nor up when the browser clock is set back', () => {
    assert.equal(secondsLeft('2026-12-23T03:05:00Z', server, 900_000), 0);
    assert.equal(secondsLeft('2026-12-23T03:05:00Z', server, -3_600_000), 300);
  });
  it('is unknown without a deadline', () => {
    assert.equal(secondsLeft(undefined, server, 0), undefined);
    assert.equal(secondsLeft('2026-12-23T03:05:00Z', 'nonsense', 0), undefined);
  });
  it('reads as minutes and seconds', () => {
    assert.deepEqual([300, 65, 9, 0].map(countdown), ['5:00', '1:05', '0:09', '0:00']);
  });
});

describe('accept and reject', () => {
  const never = () => Promise.reject(new Error('not read'));
  it('an answer is the result; the order is not read again', async () => {
    assert.deepEqual(await decideOrder(accept, async () => accepted, never), { order: accepted, asAsked: true });
  });
  it('a reject that finds an earlier reason says so', async () => {
    const r = await decideOrder({ action: 'reject', reason: 'OTHER' }, async () => rejected('TOO_BUSY'), never);
    assert.equal(r.asAsked, false);
    assert.equal(decisionText(r), 'Order Q1-261223-001 is already rejected: too busy.');
  });
  it('each 409 shows what became of the order', async () => {
    const cases: Array<[string, StoreOrder, RegExp]> = [
      ['ACCEPT_WINDOW_CLOSED', rejected('ACCEPT_TIMEOUT'), /automatically: nobody answered in time/],
      ['ORDER_REJECTED', rejected('OUT_OF_STOCK'), /already rejected: out of stock/],
      ['ORDER_NOT_ACCEPTABLE', { ...placed, status: 'CANCELLED' }, /was cancelled/],
    ];
    for (const [code, now, text] of cases) assert.match(decisionText(await decideOrder(accept, fail(refused(code)), async () => now)), text);
    const reject = await decideOrder({ action: 'reject', reason: 'OTHER' }, fail(refused('ORDER_ACCEPTED')), async () => accepted);
    assert.deepEqual([reject.asAsked, decisionText(reject)], [false, 'Order Q1-261223-001 is already accepted.']);
  });
  it('a 409 for an order that is still listed, or cannot be read, is explained by its code', async () => {
    for (const read of [async () => placed, fail(new AppError(503, 'down'))]) {
      await assert.rejects(decideOrder(accept, fail(refused('ACCEPT_WINDOW_CLOSED')), read), /Too late/);
      await assert.rejects(decideOrder(accept, fail(refused('ORDER_REJECTED')), read), /already rejected/);
      await assert.rejects(decideOrder(accept, fail(refused('ORDER_ACCEPTED')), read), /already accepted/);
      await assert.rejects(decideOrder(accept, fail(refused('ORDER_NOT_REJECTABLE')), read), /no longer/);
    }
  });
  it('no answer: done after all, or safe to press again', async () => {
    assert.deepEqual(await decideOrder(accept, fail(noAnswer), async () => accepted), { order: accepted, asAsked: true });
    await assert.rejects(decideOrder(accept, fail(noAnswer), async () => placed), /safely try again/);
    const e500 = new AppError(500, 'x', [], { outcomeUnknown: true, requestId: 'ab12cd34' });
    await assert.rejects(decideOrder(accept, fail(e500), fail(noAnswer)), (e: AppError) => e.outcomeUnknown && e.message.includes('(request ab12cd34)'));
  });
  it('ORDER_BUSY, 404 and 401 pass through without reading the order', async () => {
    for (const e of [new AppError(503, 'busy', [], { code: 'ORDER_BUSY' }), new AppError(404, 'x'), new AppError(401, 'x', [], { code: 'UNAUTHENTICATED' })]) {
      await assert.rejects(decideOrder(accept, fail(e), never), (got) => got === e);
    }
  });
});

describe('notes about decisions', () => {
  const failed = (error: AppError, id = 'o1'): DecisionNote => ({ order: { ...placed, id }, decision: accept, error });
  const busy = new AppError(503, 'busy', [], { code: 'ORDER_BUSY' });
  it('a failed decision whose order left the list becomes its result', async () => {
    for (const error of [noAnswer, busy]) {
      const done = await resolveNote(failed(error), async () => accepted);
      assert.deepEqual([done?.error, done?.result], [undefined, { order: accepted, asAsked: true }]);
      const late = await resolveNote(failed(error), async () => rejected('ACCEPT_TIMEOUT'));
      assert.match(decisionText(late!.result!), /nobody answered in time/);
    }
  });
  it('stays when the order cannot be read, or waits after all', async () => {
    assert.equal(await resolveNote(failed(noAnswer), fail(new AppError(503, 'down'))), undefined);
    assert.equal(await resolveNote(failed(noAnswer), async () => placed), undefined);
  });
  it('one per order; many results never push a failure out', () => {
    let notes = [failed(noAnswer)];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) notes = withNote(notes, { order: { ...accepted, id }, decision: accept, result: { order: accepted, asAsked: true } });
    assert.deepEqual(notes.map((n) => n.order.id), ['f', 'e', 'd', 'c', 'b', 'o1']);
    notes = withNote(notes, failed(busy));
    assert.deepEqual([notes.length, notes[0].error], [6, busy]);
  });
  it('claims no failure when the outcome is unknown', () => {
    assert.match(failureTitle(failed(noAnswer)), /not clear/);
    assert.match(failureTitle(failed(busy)), /Could not accept/);
  });
  it('a later state of an accepted order is not called rejected', () => {
    assert.doesNotMatch(decisionText({ order: { ...placed, status: 'PREPARING' }, asAsked: false }), /is .*rejected/);
  });
});

describe('reject reasons', () => {
  it('staff choose from four; the timeout is shown but never offered', () => {
    assert.deepEqual(STAFF_REJECT_REASONS, ['OUT_OF_STOCK', 'TOO_BUSY', 'STORE_CLOSING', 'OTHER']);
    assert.equal(rejectReasonLabel('ACCEPT_TIMEOUT'), 'Not answered in time');
    assert.equal(rejectReasonLabel('NEW_CODE'), 'NEW_CODE');
  });
});

it('a 404 says that access may still be on its way', () => {
  assert.match(storeOrdersError(new AppError(404, 'Store not found')).message, /can take a minute/);
  const other = new AppError(503, 'x');
  assert.equal(storeOrdersError(other), other);
});
