import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DependencyList, type Dispatch, type SetStateAction } from 'react';
import { toAppError, type AppError } from '../../domain/errors';
import type { Observable } from '../../ports';
import { pagedView, type MorePages } from './keyset';
import { createPoller, type Poller } from './poller';
import { createWatcher, type Watcher } from './watcher';

// Data hooks (ADR 0001). Swap for TanStack Query when caching/invalidation across pages is needed.

export interface AsyncState<T> {
  data: T | undefined;
  error: AppError | undefined;
  loading: boolean;
  reload: () => void;
  setData: Dispatch<SetStateAction<T | undefined>>;
}

const failedLoads = new Set<() => void>();

/** Loads again what failed because the session had ended; called after the same user signed in again. */
export function retryLoadsAfterSignIn() {
  [...failedLoads].forEach((reload) => reload());
}

/** Loads when deps change; results of stale calls are ignored. */
export function useAsync<T>(load: () => Promise<T>, deps: DependencyList, enabled = true): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<AppError>();
  const [loading, setLoading] = useState(enabled);
  const [tick, setTick] = useState(0);
  const callId = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const id = ++callId.current;
    setLoading(true);
    setError(undefined);
    load()
      .then((result) => id === callId.current && setData(result))
      .catch((e) => id === callId.current && setError(toAppError(e)))
      .finally(() => id === callId.current && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  useRetryAfterSignIn(error, reload);
  return { data, error, loading, reload, setData };
}

function useRetryAfterSignIn(error: AppError | undefined, reload: () => void) {
  const sessionEnded = error?.code === 'UNAUTHENTICATED';
  useEffect(() => {
    if (!sessionEnded) return;
    failedLoads.add(reload);
    return () => {
      failedLoads.delete(reload);
    };
  }, [sessionEnded, reload]);
}

export interface PagedState<T> {
  items: T[];
  /** False until the first page has arrived. */
  loaded: boolean;
  hasMore: boolean;
  loading: boolean;
  error: AppError | undefined;
  loadMore: () => void;
  reload: () => void;
}

/**
 * Keyset pages, appended on demand. `of` names the list (e.g. the merchant id; undefined = nothing to load): pages of
 * another list are never shown while the new one loads or after it failed.
 */
export function useKeyset<T>(load: (after?: string) => Promise<{ items: T[]; next?: string }>, of: string | undefined): PagedState<T> {
  const answer = useAsync(() => load().then((page) => ({ page, of })), [of], of !== undefined);
  const [more, setMore] = useState<MorePages<T>>();
  const view = pagedView(of, answer.data, more);
  const loadMore = async () => {
    const { first, next } = view;
    if (!first || next === undefined || view.more?.loading) return;
    const soFar = { after: first, items: view.more?.items ?? [], next };
    // A result for an older first page is dropped.
    const settle = (result: MorePages<T>) => setMore((m) => (m?.after === first ? result : m));
    setMore({ ...soFar, loading: true });
    try {
      const page = await load(next);
      settle({ after: first, items: [...soFar.items, ...page.items], next: page.next, loading: false });
    } catch (e) {
      settle({ ...soFar, loading: false, error: toAppError(e) });
    }
  };
  return {
    items: view.items,
    loaded: view.loaded,
    hasMore: view.next !== undefined,
    loading: answer.loading || (view.more?.loading ?? false),
    error: answer.error ?? view.more?.error,
    loadMore: () => void loadMore(),
    reload: answer.reload,
  };
}

export interface PollingState<T> {
  data: T | undefined;
  /** The last round failed. `data` is then the older answer, except after a 404. */
  error: AppError | undefined;
  refresh: () => void;
}

/**
 * Loads again and again while `enabled`, as far as the browser allows also in a hidden tab, and at once when the tab is
 * shown. After a 404 it waits `notFoundMs`. `of` names the thing loaded: data of another one is never shown.
 */
export function usePolling<T>(load: () => Promise<T>, { of, everyMs, notFoundMs, enabled }: { of: string; everyMs: number; notFoundMs: number; enabled: boolean }): PollingState<T> {
  const [state, setState] = useState<{ of: string; data?: T; error?: AppError }>({ of });
  const latest = useRef(load);
  latest.current = load;
  const poller = useRef<Poller>(undefined);
  useEffect(() => {
    if (!enabled) return;
    const p = createPoller<T>({
      load: () => latest.current(),
      waitMs: (e) => (e !== undefined && toAppError(e).isNotFound ? notFoundMs : everyMs),
      onData: (data) => setState({ of, data }),
      onError: (e) => {
        const error = toAppError(e);
        setState((s) => ({ of, error, data: s.of === of && !error.isNotFound ? s.data : undefined }));
      },
    });
    poller.current = p;
    p.start();
    const onVisible = () => {
      if (document.visibilityState === 'visible') p.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      p.stop();
    };
  }, [of, everyMs, notFoundMs, enabled]);
  const refresh = useCallback(() => poller.current?.refresh(), []);
  const mine = state.of === of;
  return { data: mine ? state.data : undefined, error: mine ? state.error : undefined, refresh };
}

export interface WatchState<T> {
  data: T | undefined;
  /** The last round failed. `data` is then the older answer, except after a 404. */
  error: AppError | undefined;
  /** A round the user asked for is running. */
  refreshing: boolean;
  refresh: () => void;
  /** See `Watcher`. For the thing watched now: a page that changes `of` while a write runs must not call it. */
  settle: (data: T) => void;
}

/** `createWatcher` for a page: starts again whenever the tab is shown. `of` names the thing loaded: data of another one is never shown. */
export function useWatch<T>(load: () => Promise<T>, { of, waitMs }: { of: string; waitMs: (newest: T | undefined, watchedForMs: number) => number | undefined }): WatchState<T> {
  const [state, setState] = useState<{ of: string; data?: T; error?: AppError; refreshing?: boolean }>({ of });
  const latest = useRef({ load, waitMs });
  latest.current = { load, waitMs };
  const watcher = useRef<Watcher<T>>(undefined);
  useEffect(() => {
    const w = createWatcher<T>({
      load: () => latest.current.load(),
      waitMs: (newest, watchedFor) => latest.current.waitMs(newest, watchedFor),
      onData: (data) => setState({ of, data }),
      onError: (error) => setState((s) => ({ of, error, data: s.of === of && !error.isNotFound ? s.data : undefined })),
      isVisible: () => document.visibilityState === 'visible',
      now: () => performance.now(),
    });
    watcher.current = w;
    w.restart();
    document.addEventListener('visibilitychange', w.restart);
    return () => {
      document.removeEventListener('visibilitychange', w.restart);
      w.stop();
    };
  }, [of]);
  const refresh = useCallback(() => {
    if (watcher.current?.restart()) setState((s) => ({ ...s, refreshing: true }));
  }, []);
  useRetryAfterSignIn(state.error, refresh);
  const settle = useCallback((data: T) => watcher.current?.settle(data), []);
  const mine = state.of === of;
  return { data: mine ? state.data : undefined, error: mine ? state.error : undefined, refreshing: mine && !!state.refreshing, refresh, settle };
}

/** False once the page is gone: a write that finishes later must not navigate somebody else's screen. */
export function useMounted(): () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current, []);
}

export interface ActionState<A extends unknown[], R> {
  run: (...args: A) => Promise<R | undefined>;
  pending: boolean;
  error: AppError | undefined;
  reset: () => void;
}

/** Wraps a write: tracks pending + error, ignores a second call while one is pending (double submit). */
export function useAction<A extends unknown[], R>(action: (...args: A) => Promise<R>): ActionState<A, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AppError>();
  const busy = useRef(false);
  const run = useCallback(
    async (...args: A) => {
      if (busy.current) return undefined;
      busy.current = true;
      setPending(true);
      setError(undefined);
      try {
        return await action(...args);
      } catch (e) {
        setError(toAppError(e));
        return undefined;
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [action],
  );
  return { run, pending, error, reset: () => setError(undefined) };
}

/** Subscribes a component to an adapter-owned Observable (cart, session, workspace…). */
export function useObservable<T>(source: Observable<T>): T {
  return useSyncExternalStore(source.subscribe, source.get);
}
