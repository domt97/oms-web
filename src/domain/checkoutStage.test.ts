import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Checkout } from './checkout';
import { afterFailedPlacing, afterPlacing, afterRead, isStillOpen, type Stage } from './checkoutStage';

const checkout = (over: Partial<Checkout> = {}): Checkout => ({ cartId: 'c1', version: 5, status: 'PLACING', orders: [], reasons: [], repeated: false, ...over });
const form: Stage = { step: 'open', round: 2 };
const lost = { cartId: 'c1', version: 5, failedAt: 1_000 };
const placed = checkout({ status: 'PLACED' });
const rejected = checkout({ status: 'REJECTED' });

describe('the steps of the checkout page', () => {
  it('after the answer to "Place order"', () => {
    assert.deepEqual(afterPlacing(form, checkout()), { step: 'waiting', round: 2, earlier: false });
    assert.deepEqual(afterPlacing(form, checkout({ repeated: true })), { step: 'waiting', round: 2, earlier: true });
    assert.deepEqual(afterPlacing(form, { ...placed, repeated: true }), { step: 'placed', round: 2, checkout: { ...placed, repeated: true }, earlier: true });
    assert.deepEqual(afterPlacing(form, rejected), { step: 'open', round: 3, decided: rejected }, 'a new round: the cart and the fees are read again');
  });
  it('after a failure', () => {
    assert.deepEqual(afterFailedPlacing(form, { then: 'follow' }, lost), { step: 'waiting', round: 2, earlier: true });
    assert.deepEqual(afterFailedPlacing(form, { then: 'findOut' }, lost), { step: 'waiting', round: 2, sent: lost, earlier: true });
    assert.deepEqual(afterFailedPlacing(form, { then: 'tell', text: 't', reloadCart: true }, lost), { step: 'open', round: 3, notice: 't' });
    assert.equal(afterFailedPlacing(form, { then: 'tell', text: 't', reloadCart: false }, lost), undefined);
  });
  it('a lost try: no order is believed only 10 s later, an order at once', () => {
    const waiting = afterFailedPlacing(form, { then: 'findOut' }, lost)!;
    const how = { sent: lost, earlier: true };
    for (const askedAt of [1_000, 10_999]) {
      assert.equal(isStillOpen({ askedAt }, lost), true);
      assert.equal(afterRead(waiting, { askedAt }, how), waiting);
    }
    const again = afterRead(waiting, { askedAt: 11_000 }, how);
    assert.ok(again.step === 'open' && again.round === 3 && /no order so far/.test(again.notice!));
    assert.deepEqual(afterRead(waiting, { newest: placed, askedAt: 1_000 }, how), { step: 'placed', round: 2, checkout: placed, earlier: true });
    assert.equal(afterRead(waiting, { newest: checkout(), askedAt: 99_000 }, how), waiting);
  });
  it("an order of another tab is followed from the page's first step; an outcome is never replaced", () => {
    const how = { earlier: false };
    assert.equal(afterRead(form, { newest: checkout(), askedAt: 0 }, how), form);
    assert.deepEqual(afterRead(form, { newest: rejected, askedAt: 0 }, how), { step: 'open', round: 3, decided: rejected });
    const done: Stage = { step: 'placed', round: 2, checkout: placed, earlier: false };
    assert.equal(afterRead(done, { newest: rejected, askedAt: 0 }, how), done);
  });
});
