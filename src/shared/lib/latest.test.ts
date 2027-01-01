import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLatestSender } from './latest';

const settle = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  let timer: { run: () => void; ms: number } | undefined;
  const calls: Array<{ value: number; answer: (r: string) => void; fail: (e: unknown) => void }> = [];
  const done: string[] = [];
  const errors: unknown[] = [];
  const sender = createLatestSender<number, string>({
    waitMs: 400,
    send: (value) => new Promise((answer, fail) => calls.push({ value, answer, fail })),
    onDone: (r) => done.push(r),
    onError: (e) => errors.push(e),
    timers: { set: (run, ms) => (timer = { run, ms }), clear: () => (timer = undefined) },
  });
  /** The waiting time is over. */
  const elapse = () => {
    const t = timer;
    timer = undefined;
    t?.run();
  };
  return { sender, calls, done, errors, elapse, waits: () => timer?.ms, sent: () => calls.map((c) => c.value) };
}

describe('the last of many values', () => {
  it('goes out once, after the waiting time', () => {
    const t = setup();
    for (const v of [2, 3, 4, 5, 6]) t.sender.push(v);
    assert.deepEqual(t.sent(), []);
    t.elapse();
    assert.deepEqual(t.sent(), [6]);
  });
  it('a value may wait another time than usual', () => {
    const t = setup();
    t.sender.push(2, 1000);
    assert.equal(t.waits(), 1000);
    t.sender.push(3);
    assert.equal(t.waits(), 400);
  });
  it('never two calls at once; the outcome of an overtaken value is not told', async () => {
    const t = setup();
    t.sender.push(2);
    t.elapse();
    t.sender.push(3);
    t.elapse();
    assert.deepEqual(t.sent(), [2]);
    t.calls[0].answer('two');
    await settle();
    assert.deepEqual(t.sent(), [2, 3]);
    assert.deepEqual(t.done, []);
    t.calls[1].answer('three');
    await settle();
    assert.deepEqual(t.done, ['three']);
  });
  it('a value still waiting is not hurried by the end of the call before', async () => {
    const t = setup();
    t.sender.push(2);
    t.elapse();
    t.sender.push(3);
    t.calls[0].fail('lost');
    await settle();
    assert.deepEqual(t.sent(), [2]);
    assert.deepEqual(t.errors, []);
    t.elapse();
    assert.deepEqual(t.sent(), [2, 3]);
  });
  it('a failure is told, and the next value goes out', async () => {
    const t = setup();
    t.sender.push(2);
    t.elapse();
    t.calls[0].fail('lost');
    await settle();
    assert.deepEqual(t.errors, ['lost']);
    t.sender.push(3);
    t.elapse();
    assert.deepEqual(t.sent(), [2, 3]);
  });
  it('flush sends at once what waits, or right after the running call; and nothing twice', async () => {
    const t = setup();
    t.sender.flush();
    t.sender.push(2);
    t.sender.flush();
    t.elapse();
    assert.deepEqual(t.sent(), [2]);
    t.sender.push(3);
    t.sender.flush();
    assert.deepEqual(t.sent(), [2]);
    t.calls[0].answer('two');
    await settle();
    assert.deepEqual(t.sent(), [2, 3]);
  });
  it('drop forgets what waits; idle waits for the running call only', async () => {
    const t = setup();
    t.sender.push(2);
    t.elapse();
    t.sender.push(3);
    t.sender.drop();
    let idle = false;
    void t.sender.idle().then(() => (idle = true));
    await settle();
    assert.equal(idle, false);
    t.calls[0].answer('two');
    await settle();
    assert.equal(idle, true);
    t.elapse();
    assert.deepEqual(t.sent(), [2]);
    t.sender.push(4);
    t.elapse();
    assert.deepEqual(t.sent(), [2, 4], 'usable again');
  });
});
