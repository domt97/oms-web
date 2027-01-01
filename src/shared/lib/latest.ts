export interface LatestSender<T> {
  /** The value to send. Replaces one that still waits. `waitMs`: for this value, instead of the usual time. */
  push(value: T, waitMs?: number): void;
  /** Sends what waits without waiting any longer. */
  flush(): void;
  /** Forgets what waits; a running call goes on. */
  drop(): void;
  /** Resolves when no call runs. */
  idle(): Promise<void>;
}

interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const browserTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/**
 * Sends the last of many values: `waitMs` after the last push, one call at a time. `onDone` and `onError` tell the outcome of the
 * last value only; an older one that failed is overtaken by the value that waits. Usable again after `flush` and `drop`.
 */
export function createLatestSender<T, R>(options: { send: (value: T) => Promise<R>; waitMs: number; onDone: (result: R) => void; onError: (e: unknown) => void; timers?: Timers }): LatestSender<T> {
  const timers = options.timers ?? browserTimers;
  let waiting: { value: T; due: boolean } | undefined;
  let timer: unknown;
  let running: Promise<void> | undefined;

  const send = async (value: T): Promise<() => void> => {
    try {
      const result = await options.send(value);
      return () => options.onDone(result);
    } catch (e) {
      return () => options.onError(e);
    }
  };
  const startIfDue = () => {
    if (running || !waiting?.due) return;
    const { value } = waiting;
    waiting = undefined;
    running = send(value).then((settle) => {
      running = undefined;
      if (waiting) startIfDue();
      else settle();
    });
  };
  const due = () => {
    if (!waiting) return;
    waiting.due = true;
    startIfDue();
  };

  return {
    push(value, waitMs = options.waitMs) {
      timers.clear(timer);
      waiting = { value, due: false };
      timer = timers.set(due, waitMs);
    },
    flush() {
      timers.clear(timer);
      due();
    },
    drop() {
      timers.clear(timer);
      waiting = undefined;
    },
    async idle() {
      while (running) await running;
    },
  };
}
