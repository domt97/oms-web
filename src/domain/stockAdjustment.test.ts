import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from './errors';
import { withSaved, type Inventory } from './inventory';
import { begin, isOpen, NO_ADJUSTMENT, notSaved, settle, type StockAdjustment, type StockChange } from './stockAdjustment';

const receive10: StockChange = { type: 'RECEIVE', quantity: 10, reason: 'batch' };
const damage2: StockChange = { type: 'DAMAGE', quantity: 2 };
let n = 0;
const newKey = () => `key-${++n}`;
const start = (state: StockAdjustment, change = receive10) => {
  const s = begin(state, change, newKey);
  assert.ok(s);
  return s;
};
const lost = new AppError(0, 'down', [], { outcomeUnknown: true });
const err = (status: number, code?: string, outcomeUnknown = false) => new AppError(status, 'server text', ['detail'], { code, outcomeUnknown, requestId: 'ab12cd34' });
const unanswered = () => {
  const s = start(NO_ADJUSTMENT);
  return { key: s.key, state: settle(s, s.key, lost) };
};

describe('one stock change counts once (BR-INV-12)', () => {
  it('saved: the next change takes a new key', () => {
    const first = start(NO_ADJUSTMENT);
    const after = settle(first, first.key);
    assert.deepEqual(after, { phase: 'idle' });
    assert.notEqual(start(after).key, first.key);
  });
  it('a call runs: nothing else goes out', () => {
    assert.equal(begin(start(NO_ADJUSTMENT), damage2, newKey), undefined);
  });
  it('no clear answer (network, 5xx, STOCK_BUSY): the same change with the same key, whatever the form says', () => {
    for (const e of [lost, err(500, undefined, true), err(504, 'GATEWAY_TIMEOUT', true), err(503, 'STOCK_BUSY', true), new AppError(0, 'x')]) {
      const s = start(NO_ADJUSTMENT);
      const after = settle(s, s.key, e);
      assert.equal(after.phase, 'unanswered');
      assert.deepEqual(begin(after, damage2, newKey), { phase: 'sending', key: s.key, change: receive10, again: true });
    }
  });
  it('sent again and saved: a new key next', () => {
    const { key, state } = unanswered();
    const after = settle(start(state), key);
    assert.deepEqual(after, NO_ADJUSTMENT);
    assert.notEqual(start(after).key, key);
  });
  it('a first try refused: the key is kept, also for edited content', () => {
    for (const e of [err(400), err(401, 'UNAUTHENTICATED'), err(403, 'FORBIDDEN'), err(404), err(409, 'INSUFFICIENT_STOCK'), err(429), err(503, 'AUTH_UNAVAILABLE')]) {
      const s = start(NO_ADJUSTMENT);
      const after = settle(s, s.key, e);
      assert.equal(after.phase, 'refused', String(e.status));
      assert.deepEqual(begin(after, damage2, newKey), { phase: 'sending', key: s.key, change: damage2, again: false });
    }
  });
  it('a repeat refused after the key was looked at (INSUFFICIENT_STOCK) or for its content (400): the first was not saved', () => {
    for (const e of [err(409, 'INSUFFICIENT_STOCK'), err(400)]) {
      const { key, state } = unanswered();
      const after = settle(start(state), key, e);
      assert.equal(after.phase, 'refused');
      assert.equal(start(after, damage2).key, key);
    }
  });
  it('a repeat refused before the key was looked at says nothing about the first: still unanswered, and never "nothing was saved"', () => {
    for (const e of [err(401, 'UNAUTHENTICATED'), err(403, 'FORBIDDEN'), err(404), err(429), new AppError(503, 'Nothing was saved.', [], { code: 'AUTH_UNAVAILABLE' })]) {
      const { key, state } = unanswered();
      const after = settle(start(state), key, e);
      assert.ok(after.phase === 'unanswered', String(e.status));
      assert.deepEqual(after.change, receive10);
      assert.match(after.error.message, /had no answer.*counts once/);
      assert.equal(after.error.details.length, 0);
    }
  });
  it('IDEMPOTENCY_KEY_REUSED: an earlier one counted, this one did not; new key next', () => {
    const refused = settle(...((s) => [s, s.key, err(404)] as const)(start(NO_ADJUSTMENT)));
    const edited = start(refused, damage2);
    const after = settle(edited, edited.key, err(409, 'IDEMPOTENCY_KEY_REUSED'));
    assert.equal(after.phase, 'idle');
    assert.deepEqual(notSaved(after)?.change, damage2);
    assert.match(notSaved(after)?.error.message ?? '', /earlier change was saved; this one was not/);
    assert.notEqual(start(after, damage2).key, edited.key);
  });
  it('an answer to another key, or without a call, changes nothing', () => {
    const old = start(NO_ADJUSTMENT);
    const now = start(settle(old, old.key));
    assert.equal(settle(now, old.key), now);
    assert.equal(settle(now, old.key, lost), now);
    const { key, state } = unanswered();
    assert.equal(settle(state, key), state);
  });
  it('texts: busy stock promises nothing; a plain refusal keeps the server text', () => {
    const text = (e: AppError) => {
      const s = start(NO_ADJUSTMENT);
      const after = settle(s, s.key, e);
      return after.phase === 'refused' || after.phase === 'unanswered' ? after.error : undefined;
    };
    assert.equal(text(err(503, 'STOCK_BUSY', true))?.message, 'The stock is busy. Send it again: the same change counts once.');
    assert.equal(text(err(409, 'INSUFFICIENT_STOCK'))?.message, 'Not enough available stock. Nothing was changed.');
    assert.deepEqual([text(err(400))?.message, text(err(400))?.details], ['server text', ['detail']]);
  });
  it('not saved = given back to the form to correct; never while it is sent or unanswered', () => {
    const s = start(NO_ADJUSTMENT);
    assert.deepEqual(notSaved(settle(s, s.key, err(400)))?.change, receive10);
    for (const state of [NO_ADJUSTMENT, s, settle(s, s.key, lost), settle(s, s.key)]) assert.equal(notSaved(state), undefined);
  });
  it('open = its key must not be lost', () => {
    const s = start(NO_ADJUSTMENT);
    assert.deepEqual([NO_ADJUSTMENT, s, settle(s, s.key, lost), settle(s, s.key, err(400))].map(isOpen), [false, true, true, false]);
  });
});

describe('the answered stock on screen', () => {
  const row = (id: string, quantity: number, updatedAt: string) => ({ id, quantity, updatedAt }) as Inventory;
  const list = [row('a', 40, '2026-12-24T03:00:00Z'), row('b', 5, '2026-12-24T03:00:00Z')];
  it('replaces its own row only, also one of the same moment', () => {
    assert.deepEqual(withSaved(list, row('a', 50, '2026-12-24T03:00:01.123456Z')).map((i) => i.quantity), [50, 5]);
    assert.deepEqual(withSaved(list, row('b', 6, '2026-12-24T03:00:00Z')).map((i) => i.quantity), [40, 6]);
  });
  it('keeps a newer row that a Refresh brought meanwhile, and ignores an inventory that is not there', () => {
    assert.deepEqual(withSaved([row('a', 45, '2026-12-24T03:00:02Z')], row('a', 50, '2026-12-24T03:00:01Z')).map((i) => i.quantity), [45]);
    assert.deepEqual(withSaved(list, row('z', 1, '2026-12-24T04:00:00Z')), list);
  });
});
