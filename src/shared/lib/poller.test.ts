import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPoller } from './poller';

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const answers: Array<{ resolve: (v: string) => void; reject: (e: unknown) => void }> = [];
  const seen: string[] = [];
  const waits: number[] = [];
  let pending: (() => void) | undefined;
  const poller = createPoller<string>({
    load: () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
    waitMs: (error) => (error ? 60_000 : 15_000),
    onData: (d) => seen.push(d),
    onError: () => seen.push('error'),
    timers: {
      set: (run, ms) => {
        waits.push(ms);
        pending = run;
        return run;
      },
      clear: () => (pending = undefined),
    },
  });
  return { poller, answers, seen, waits, waiting: () => pending !== undefined, fire: () => pending?.() };
}

describe('polling', () => {
  it('waits for the answer before the next round, and goes on after a failure', async () => {
    const t = setup();
    t.poller.start();
    t.poller.start();
    assert.deepEqual([t.answers.length, t.waiting()], [1, false]);
    t.answers[0].reject(new Error('down'));
    await tick();
    assert.equal(t.waiting(), true);
    t.fire();
    t.answers[1].resolve('b');
    await tick();
    assert.deepEqual([t.seen, t.waits], [['error', 'b'], [60_000, 15_000]]);
  });
  it('a refresh drops the older answer and keeps one timer', async () => {
    const t = setup();
    t.poller.start();
    t.poller.refresh();
    t.answers[1].resolve('new');
    await tick();
    t.answers[0].resolve('old');
    await tick();
    assert.deepEqual([t.seen, t.waiting()], [['new'], true]);
  });
  it('stopped: no answer, no timer, no refresh; starts again at once', async () => {
    const t = setup();
    t.poller.start();
    t.poller.stop();
    t.answers[0].resolve('late');
    t.poller.refresh();
    await tick();
    assert.deepEqual([t.seen, t.waiting(), t.answers.length], [[], false, 1]);
    t.poller.start();
    assert.equal(t.answers.length, 2);
  });
  it('a round says whether another one follows; a start later begins again', async () => {
    const rounds: string[] = [];
    let waiting = 0;
    const poller = createPoller<string>({
      load: async () => 'done',
      waitMs: (error, data) => (error === undefined && data === 'done' ? undefined : 1),
      onData: (d) => rounds.push(d),
      onError: () => {},
      timers: { set: () => ++waiting, clear: () => {} },
    });
    poller.start();
    await tick();
    assert.deepEqual([rounds, waiting], [['done'], 0]);
    poller.stop();
    poller.start();
    await tick();
    assert.deepEqual(rounds, ['done', 'done']);
  });
});
