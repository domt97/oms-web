import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../../../domain/errors';
import type { Inventory } from '../../../domain/inventory';
import type { StockChange } from '../../../domain/stockAdjustment';
import { createStockChanges, leaveQuestion, type StockAnswer, type StockTarget } from './stockChanges';

const receive10: StockChange = { type: 'RECEIVE', quantity: 10 };
const target = (inventoryId: string): StockTarget => ({ merchantId: 'm', storeId: 's', inventoryId, sku: `SKU-${inventoryId}`, productName: 'Coffee' });
const lost = new AppError(0, 'down', [], { outcomeUnknown: true });

function setup() {
  const calls: Array<{ id: string; change: StockChange; key: string; done: (e?: AppError) => void }> = [];
  let n = 0;
  const changes = createStockChanges(
    {
      adjust: (_m, _s, id, change, key) =>
        new Promise((resolve, reject) => {
          calls.push({ id, change, key, done: (e) => (e ? reject(e) : resolve({ id, sku: `SKU-${id}` } as Inventory)) });
        }),
    },
    () => `key-${++n}`,
  );
  const answers: Array<[string, StockAnswer]> = [];
  const stop = changes.onAnswer((id, a) => answers.push([id, a]));
  const phase = (id: string) => changes.get().get(id)?.state.phase;
  return { calls, changes, answers, stop, phase };
}

describe('open stock changes', () => {
  it('a double click, or the form opened again: one call', async () => {
    const t = setup();
    const first = t.changes.send(target('a'), receive10);
    assert.equal(t.phase('a'), 'sending', 'stored before the request goes out');
    assert.equal(await t.changes.send(target('a'), receive10), false);
    t.calls[0].done();
    assert.equal(await first, true);
    assert.equal(t.calls.length, 1);
    assert.equal(t.phase('a'), 'idle');
  });
  it('a lost answer: sent again as it was with the same key, then a new key', async () => {
    const t = setup();
    const first = t.changes.send(target('a'), receive10);
    t.calls[0].done(lost);
    assert.equal(await first, false);
    const again = t.changes.send(target('a'), { type: 'DAMAGE', quantity: 1 });
    t.calls[1].done();
    assert.equal(await again, true);
    void t.changes.send(target('a'), receive10);
    assert.deepEqual(t.calls.map((c) => [c.change, c.key]), [[receive10, 'key-1'], [receive10, 'key-1'], [receive10, 'key-2']]);
    assert.deepEqual(t.answers.map(([id, a]) => [id, 'saved' in a ? a.change : a.error.status]), [['a', 0], ['a', receive10]]);
  });
  it('each option has its own key and does not wait for another', () => {
    const t = setup();
    void t.changes.send(target('a'), receive10);
    void t.changes.send(target('b'), receive10);
    assert.deepEqual(t.calls.map((c) => [c.id, c.key]), [['a', 'key-1'], ['b', 'key-2']]);
  });
  it('an answer that comes after the page is gone still settles the change', async () => {
    const t = setup();
    const sent = t.changes.send(target('a'), receive10);
    t.stop();
    t.calls[0].done();
    await sent;
    assert.equal(t.phase('a'), 'idle');
    assert.equal(t.answers.length, 0);
  });
  it('subscribers see a new snapshot for every step, and the same one in between', async () => {
    const t = setup();
    let told = 0;
    const stop = t.changes.subscribe(() => told++);
    const before = t.changes.get();
    const sent = t.changes.send(target('a'), receive10);
    assert.notEqual(t.changes.get(), before);
    assert.equal(t.changes.get(), t.changes.get());
    t.calls[0].done();
    await sent;
    assert.equal(told, 2);
    stop();
    void t.changes.send(target('a'), receive10);
    assert.equal(told, 2);
  });
  it('asks before leaving only while a change is on its way or unanswered, and names it', async () => {
    const t = setup();
    assert.equal(leaveQuestion(t.changes.get()), undefined);
    const sent = t.changes.send(target('a'), receive10);
    assert.match(leaveQuestion(t.changes.get()) ?? '', /Receive 10 · Coffee \(SKU-a\)/);
    t.calls[0].done(lost);
    await sent;
    assert.match(leaveQuestion(t.changes.get()) ?? '', /Receive 10/);
    const again = t.changes.send(target('a'), receive10);
    t.calls[1].done(new AppError(409, 'x', [], { code: 'INSUFFICIENT_STOCK' }));
    await again;
    assert.equal(leaveQuestion(t.changes.get()), undefined);
  });
});
