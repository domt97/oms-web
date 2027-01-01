import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from '../../domain/errors';
import { createWatcher } from './watcher';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Every load waits until the test answers it. Watches every 15 s while the data is 'open', for 60 s. */
function setup() {
  const loads: Array<{ resolve: (v: string) => void; reject: (e: unknown) => void }> = [];
  const seen: string[] = [];
  const t = { now: 1_000, visible: true };
  let pending: (() => void) | undefined;
  const watcher = createWatcher<string>({
    load: () => new Promise((resolve, reject) => loads.push({ resolve, reject })),
    waitMs: (newest, watchedFor) => (newest === 'open' && watchedFor < 60_000 ? 15_000 : undefined),
    onData: (d) => seen.push(d),
    onError: (e) => seen.push(`error ${e.status}`),
    isVisible: () => t.visible,
    now: () => t.now,
    timers: { set: (run) => (pending = run), clear: () => (pending = undefined) },
  });
  const answer = async (v: string | AppError) => {
    const load = loads.at(-1)!;
    if (typeof v === 'string') load.resolve(v);
    else load.reject(v);
    await tick();
  };
  return { t, watcher, loads, seen, answer, waits: () => pending !== undefined, fire: () => pending?.() };
}

describe('watching something that changes', () => {
  it('goes on while it is open, and ends when it is decided', async () => {
    const { watcher, loads, seen, answer, waits, fire } = setup();
    assert.equal(watcher.restart(), true);
    await answer('open');
    assert.equal(waits(), true);
    fire();
    await answer('decided');
    assert.deepEqual([seen, loads.length, waits()], [['open', 'decided'], 2, false]);
  });
  it('ends after its time; a restart begins a new one', async () => {
    const { t, watcher, answer, waits } = setup();
    watcher.restart();
    t.now += 60_000;
    await answer('open');
    assert.equal(waits(), false);
    watcher.restart();
    await answer('open');
    assert.equal(waits(), true);
  });
  it('a failed round goes on with what was known; not after a 404 or the end of the session', async () => {
    for (const [e, goesOn] of [[new AppError(503, 'x'), true], [new AppError(404, 'x'), false], [new AppError(401, 'x', [], { code: 'UNAUTHENTICATED' }), false]] as const) {
      const { watcher, seen, answer, waits, fire } = setup();
      watcher.restart();
      await answer('open');
      fire();
      await answer(e);
      assert.deepEqual([seen, waits()], [['open', `error ${e.status}`], goesOn]);
    }
  });
  it('a first round that fails is not repeated by itself: nothing is known to be open', async () => {
    const { watcher, answer, waits } = setup();
    watcher.restart();
    await answer(new AppError(503, 'x'));
    assert.equal(waits(), false);
  });
  it('never in a hidden tab, also when it is asked to restart there', async () => {
    const { t, watcher, loads, seen, answer, waits } = setup();
    watcher.restart();
    await answer('open');
    t.visible = false;
    assert.equal(watcher.restart(), false);
    assert.deepEqual([loads.length, waits()], [1, false]);
    t.visible = true;
    watcher.restart();
    assert.equal(loads.length, 2);
    watcher.stop();
    await answer('late');
    assert.deepEqual(seen, ['open']);
  });
  it('the answer of a write wins over a round still running and ends the rounds, also when the next one fails', async () => {
    const { watcher, seen, answer, waits } = setup();
    watcher.restart();
    await answer('open');
    watcher.restart();
    watcher.settle('cancelled');
    await answer('open');
    assert.deepEqual([seen, waits()], [['open', 'cancelled'], false]);
    watcher.restart();
    await answer(new AppError(503, 'x'));
    assert.equal(waits(), false);
  });
});
