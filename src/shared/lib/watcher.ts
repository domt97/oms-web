import { toAppError, type AppError } from '../../domain/errors';
import { createPoller, type Timers } from './poller';

export interface Watcher<T> {
  /** Loads now and watches from the beginning; in a hidden tab it only stops. False: hidden. */
  restart(): boolean;
  stop(): void;
  /** The answer of a write: drops a round still running, which may be older, and ends the rounds until the next restart. */
  settle(data: T): void;
}

/**
 * Loads at once and then as `waitMs` says, never in a hidden tab. `waitMs` gets the newest data and for how long it has been watching;
 * undefined ends the rounds. A 404 and the end of the session end them too.
 */
export function createWatcher<T>(options: {
  load: () => Promise<T>;
  waitMs: (newest: T | undefined, watchedForMs: number) => number | undefined;
  onData: (data: T) => void;
  onError: (error: AppError) => void;
  isVisible: () => boolean;
  /** Any clock that only goes forward. */
  now: () => number;
  timers?: Timers;
}): Watcher<T> {
  let since = 0;
  let newest: T | undefined;
  const poller = createPoller<T>({
    load: options.load,
    waitMs: (e, data) => {
      if (e === undefined) newest = data;
      else if (toAppError(e).isNotFound || toAppError(e).code === 'UNAUTHENTICATED') return undefined;
      return options.waitMs(newest, options.now() - since);
    },
    onData: options.onData,
    onError: (e) => options.onError(toAppError(e)),
    timers: options.timers,
  });
  return {
    restart() {
      poller.stop();
      if (!options.isVisible()) return false;
      since = options.now();
      poller.start();
      return true;
    },
    stop: poller.stop,
    settle(data) {
      poller.stop();
      newest = data;
      options.onData(data);
    },
  };
}
