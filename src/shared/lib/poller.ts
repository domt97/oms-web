export interface Poller {
  start(): void;
  /** Also drops the answer of a call still running. */
  stop(): void;
  /** Loads now. The answer of a call still running is dropped: it may be older than what the user just did. */
  refresh(): void;
}

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const browserTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/** Loads, waits after the answer (or failure), loads again. Timed rounds never overlap; a refresh replaces the running one. */
export function createPoller<T>(options: { load: () => Promise<T>; /** How long to wait after a round, from its error or its data; undefined: no round by itself. */ waitMs: (error?: unknown, data?: T) => number | undefined; onData: (data: T) => void; onError: (e: unknown) => void; timers?: Timers }): Poller {
  const timers = options.timers ?? browserTimers;
  let running = false;
  let round = 0;
  let timer: unknown;

  const run = async () => {
    timers.clear(timer);
    const mine = ++round;
    let failure: unknown;
    let data: T | undefined;
    try {
      data = await options.load();
      if (mine === round) options.onData(data);
    } catch (e) {
      failure = e;
      if (mine === round) options.onError(e);
    }
    if (mine !== round) return;
    const wait = options.waitMs(failure, data);
    if (wait !== undefined) timer = timers.set(() => void run(), wait);
  };

  return {
    start() {
      if (running) return;
      running = true;
      void run();
    },
    stop() {
      running = false;
      round++;
      timers.clear(timer);
    },
    refresh() {
      if (running) void run();
    },
  };
}
