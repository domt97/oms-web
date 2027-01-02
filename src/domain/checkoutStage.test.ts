import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Checkout } from './checkout';
import { afterFailedPlacing, afterPlacing, afterRead, isStillNew, isStillOpen, readAgain, type Stage } from './checkoutStage';

const checkout = (over: Partial<Checkout> = {}): Checkout => ({ cartId: 'c1', version: 5, status: 'PLACING', orders: [], reasons: [], repeated: false, ...over });
const form: Stage = { step: 'open', round: 2 };
const lost = { cartId: 'c1', version: 5, failedAt: 1_000 };
const placed = checkout({ status: 'PLACED' });
const rejected = checkout({ status: 'REJECTED' });

describe('the steps of the checkout page', () => {
  it('after the answer to "Place order"', () => {
    assert.deepEqual(afterPlacing(form, checkout(), 7), { step: 'waiting', round: 2, earlier: false, seenAt: 7 });
    assert.deepEqual(afterPlacing(form, checkout({ repeated: true }), 7), { step: 'waiting', round: 2, earlier: true, seenAt: 7 });
    assert.deepEqual(afterPlacing(form, placed, 7), { step: 'placed', round: 2, checkout: placed, earlier: false, isNew: true });
    assert.deepEqual(afterPlacing(form, { ...placed, repeated: true }, 7), { step: 'placed', round: 2, checkout: { ...placed, repeated: true }, earlier: true, isNew: false }, 'perhaps ordered yesterday, in another tab');
    assert.deepEqual(afterPlacing(form, rejected, 7), { step: 'open', round: 3, decided: rejected }, 'a new round: the cart and the fees are read again');
  });
  it('after a failure', () => {
    assert.deepEqual(afterFailedPlacing(form, { then: 'follow' }, lost), { step: 'waiting', round: 2, earlier: true });
    assert.deepEqual(afterFailedPlacing(form, { then: 'findOut' }, lost), { step: 'waiting', round: 2, sent: lost, earlier: true });
    assert.deepEqual(afterFailedPlacing(form, { then: 'tell', text: 't', reloadCart: true }, lost), { step: 'open', round: 3, notice: 't', refusalIsOld: true });
    assert.equal(afterFailedPlacing(form, { then: 'tell', text: 't', reloadCart: false }, lost), undefined);
  });
  it('a lost try: no order is believed only 10 s later, an order at once', () => {
    const waiting = afterFailedPlacing(form, { then: 'findOut' }, lost)!;
    const how = { sent: lost, earlier: true };
    for (const askedAt of [1_000, 10_999]) {
      assert.equal(isStillOpen({ askedAt, at: 0 }, lost), true);
      assert.equal(afterRead(waiting, { askedAt, at: 0 }, how), waiting);
    }
    const again = afterRead(waiting, { askedAt: 11_000, at: 0 }, how);
    assert.ok(again.step === 'open' && again.round === 3 && /no order so far/.test(again.notice!));
    assert.deepEqual(afterRead(waiting, { newest: placed, askedAt: 1_000, at: 0 }, how), { step: 'placed', round: 2, checkout: placed, earlier: true, isNew: false });
    assert.equal(afterRead(waiting, { newest: checkout(), askedAt: 99_000, at: 0 }, how), waiting);
  });
  it("an order of another tab is followed from the page's first step; an outcome is never replaced", () => {
    const how = { earlier: false };
    assert.equal(afterRead(form, { newest: checkout(), askedAt: 0, at: 0 }, how), form);
    assert.deepEqual(afterRead(form, { newest: rejected, askedAt: 0, at: 0 }, how), { step: 'open', round: 3, decided: rejected });
    const done: Stage = { step: 'placed', round: 2, checkout: placed, earlier: false, isNew: true };
    assert.equal(afterRead(done, { newest: rejected, askedAt: 0, at: 0 }, how), done);
  });
  it('an order is new only when it was seen being placed within the last minute', () => {
    const DAY = 24 * 60 * 60_000;
    const waiting = afterPlacing(form, checkout(), DAY);
    const isNew = (at: number, seenAt?: number) => {
      const s = afterRead(waiting, { newest: placed, askedAt: 0, at }, { earlier: false, seenAt });
      return s.step === 'placed' && s.isNew;
    };
    assert.deepEqual([isNew(DAY, DAY), isNew(DAY + 60_000, DAY)], [true, true]);
    assert.equal(isNew(DAY + 60_001, DAY), false, 'the tab was hidden or the computer slept');
    assert.equal(isNew(2 * DAY, DAY), false);
    assert.equal(isNew(DAY - 1, DAY), false, 'the clock was set back: not known');
    assert.equal(isNew(DAY), false, 'never seen being placed');
    assert.deepEqual([isStillNew(DAY, DAY), isStillNew(DAY, DAY + 240_000), isStillNew(DAY, DAY + 240_001), isStillNew(DAY, DAY - 1)], [true, true, false, false], 'the result page left open');
  });
  it('"Try again" does not bring back a refusal after which the page told something newer', () => {
    const refused = afterPlacing(form, rejected, 7);
    assert.deepEqual(readAgain(refused), { step: 'open', round: 4 }, 'still the last news: it stays');
    const told = afterFailedPlacing(refused, { then: 'tell', text: 't', reloadCart: true }, lost)!;
    const again = readAgain(told);
    assert.deepEqual(again, { step: 'open', round: 5, refusalIsOld: true });
    assert.deepEqual(readAgain(again), { step: 'open', round: 6, refusalIsOld: true });
    assert.deepEqual(afterPlacing(again, rejected, 7), { step: 'open', round: 6, decided: rejected }, 'a new refusal is told');
  });
});
