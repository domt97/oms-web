import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CartStore } from '../../../domain/cart';
import type { DeliveryQuote } from '../../../domain/checkout';
import { createDeliveryQuotes } from './deliveryQuotes';

const stores = [{ merchantId: 'm1', storeId: 's1' } as CartStore];
const to = (line1: string) => ({ line1, city: 'Hà Nội', country: 'VN' });
const tick = () => new Promise<void>((r) => setImmediate(r));

function setup() {
  let now = 0;
  const due = new Set<() => void>();
  const calls: Array<{ line1: string; answer: (fee: number) => Promise<void>; fail: () => Promise<void> }> = [];
  const fees = createDeliveryQuotes({
    fetch: ({ line1 }) =>
      new Promise<DeliveryQuote[]>((resolve, reject) =>
        calls.push({ line1, answer: (fee) => (resolve([{ storeId: 's1', quoteId: `${line1}${fee}`, fee, currency: 'VND' }]), tick()), fail: () => (reject(new Error('x')), tick()) }),
      ),
    onChange: () => {},
    now: () => now,
    timers: { set: (run) => (due.add(run), run), clear: (run) => void due.delete(run as () => void) },
  });
  const run = () => due.forEach((r) => (due.delete(r), r()));
  const fee = (line1: string) => fees.of(to(line1), stores).quotes?.[0].fee;
  return { fees, calls, run, fee, pass: (ms: number) => (now += ms) };
}

describe('the delivery fees of the form', () => {
  it('asks once per address, and not without one', () => {
    const t = setup();
    t.fees.ask(undefined, stores);
    t.fees.ask(to('a'), stores);
    t.fees.ask(to('a'), stores);
    t.run();
    t.fees.ask(to('a'), stores);
    t.run();
    assert.deepEqual(t.calls.map((c) => c.line1), ['a']);
    assert.equal(t.fees.of(to('a'), stores).loading, true);
    assert.equal(t.fees.of(to('b'), stores).loading, false);
  });
  it('a fee is given only for its own address, also when it comes late', async () => {
    const t = setup();
    t.fees.ask(to('a'), stores);
    t.run();
    t.fees.ask(to('b'), stores);
    t.run();
    assert.equal(t.calls.length, 1, 'one call at a time');
    await t.calls[0].answer(1);
    assert.deepEqual([t.fee('a'), t.fee('b')], [undefined, undefined]);
    await t.calls[1].answer(2);
    assert.deepEqual([t.fee('a'), t.fee('b')], [undefined, 2]);
  });
  it('an address changed back is asked again', async () => {
    const t = setup();
    for (const a of ['a', 'b', 'a']) {
      t.fees.ask(to(a), stores);
      t.run();
    }
    await t.calls[0].answer(1);
    await t.calls[1].answer(3);
    assert.deepEqual([t.calls.map((c) => c.line1), t.fee('a')], [['a', 'a'], 3]);
  });
  it('a failure is kept until it is asked again', async () => {
    const t = setup();
    t.fees.ask(to('a'), stores);
    t.run();
    await t.calls[0].fail();
    t.fees.ask(to('a'), stores);
    t.run();
    assert.ok(t.fees.of(to('a'), stores).error);
    t.fees.askAgain(to('a'), stores);
    t.run();
    assert.equal(t.fees.of(to('a'), stores).error, undefined);
    await t.calls[1].answer(4);
    assert.equal(t.fee('a'), 4);
  });
  it('a fee counts as read half a second after it came, and only for its address', async () => {
    const t = setup();
    t.fees.ask(to('a'), stores);
    t.run();
    t.pass(5_000);
    await t.calls[0].answer(1);
    t.pass(499);
    assert.equal(t.fees.of(to('a'), stores).isRead(), false);
    t.pass(1);
    assert.equal(t.fees.of(to('a'), stores).isRead(), true);
    assert.equal(t.fees.of(to('b'), stores).isRead(), false);
  });
  it('what was stopped before it was sent can be asked again', () => {
    const t = setup();
    t.fees.ask(to('a'), stores);
    t.fees.stop();
    t.run();
    assert.equal(t.calls.length, 0);
    t.fees.ask(to('a'), stores);
    t.run();
    assert.equal(t.calls.length, 1);
  });
});
