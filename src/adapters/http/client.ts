import type { SenderNow } from '../../domain/auth';
import { AppError } from '../../domain/errors';

// The single place that talks HTTP to the gateway (same origin: the session is an httpOnly cookie this code never sees).
// Every call carries an X-Request-Id, so a failure seen in the browser can be found in the logs.

function requestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

type QueryValue = string | number | boolean | undefined | null | Array<string | number>;
export type Query = Record<string, QueryValue>;

/** ErrorResponse of the gateway and of oms-core */
interface ErrorResponse {
  status?: number;
  error?: string;
  errors?: string[] | null;
  code?: string | null;
}

/** For shoppers and sellers: no word of the system behind it. */
const UNAVAILABLE = 'This is not available right now';
const STATUS_TEXT: Record<number, string> = {
  400: 'Invalid request',
  401: 'Sign in first',
  403: 'Not allowed',
  404: 'Not found',
  409: 'Conflict or duplicate',
  413: 'Too much data in one request',
  422: 'The request could not be processed',
  429: 'Too many requests',
  500: 'Something went wrong on our side',
  502: UNAVAILABLE,
  503: UNAVAILABLE,
  504: UNAVAILABLE,
};

const NO_ANSWER_IN_TIME = 'There was no answer in time.';
const TRY_LATER = 'Please try again in a moment.';

/** Why a call was given up without being executed. */
const NOT_SENT_AGAIN: Record<SenderNow, string> = {
  none: 'You are not signed in any more. Sign in, then try again.',
  other: 'Someone else has signed in in this browser. Nothing was done in their name.',
  unknown: 'Could not check whether you are still signed in. Nothing was done. Try again in a moment.',
  same: 'The server did not accept your session. Nothing was done. Try again.',
};
export const OUTCOME_UNKNOWN_MESSAGE = 'It may have been saved all the same: check before you try again.';
/** The same for a call with an idempotency key. */
export const SEND_AGAIN_MESSAGE = 'Send it again: the same change counts once.';

/** Answers of a write that say it was not executed. Not STOCK_BUSY and CART_BUSY: they promise nothing. */
const NOT_EXECUTED = new Set(['AUTH_UNAVAILABLE', 'CHECKOUT_NOT_OPEN', 'DELIVERY_QUOTES_BUSY', 'MEMBER_BUSY', 'ORDER_BUSY', 'PRICE_UNKNOWN', 'STORE_UNAVAILABLE']);

/** A GET answered 503 with a wait this short is repeated once (a password change of this user is running). */
const SHORT_WAIT_SECONDS = 2;

/** Per-call settings; most calls use the client defaults. */
export interface RequestOptions {
  /** Overrides the client timeout for a call known to run long (e.g. product import). */
  timeoutMs?: number;
  /** A POST that saves nothing: a failure is not reported as "may have been saved". */
  savesNothing?: boolean;
  /** This endpoint answers 503 without a code before it starts: nothing was written (the product import). */
  busyWithoutCode?: boolean;
  /** Sent as `Idempotency-Key`, on every repeat too: the server counts the write once. */
  idempotencyKey?: string;
  /** Sent as `X-Expected-User`, on every repeat too: the server refuses the write when someone else is signed in. */
  expectedUser?: string;
}

export interface HttpClient {
  get<T>(path: string, query?: Query): Promise<T>;
  post<T>(path: string, body?: unknown, query?: Query, options?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}

/** The CSRF token the gateway expects back on every write; it changes at sign-in and sign-out, so it is never kept. */
export interface CsrfTokens {
  /** The cookie's value now. */
  current(): string | undefined;
  /** Asks the gateway to set the cookie when the browser has none. */
  renew(): Promise<void>;
}

export interface SessionHooks {
  /** User id the page believes it is signed in as. */
  currentUserId(): string | undefined;
  /** Asks the gateway who is signed in now, compared with who sent the call. */
  senderNow(sentAs: string | undefined): Promise<SenderNow>;
}

export interface HttpClientOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  csrf?: CsrfTokens;
  /** Left out for the `/auth/**` calls themselves: they are never repeated after a 401. */
  session?: SessionHooks;
  sleep?: (ms: number) => Promise<void>;
}

const browserFetch: typeof fetch = (input, init) => fetch(input, init);

function toQueryString(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((v) => params.append(key, String(v)));
    else params.append(key, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function readCookie(name: string, cookies: string): string | undefined {
  for (const part of cookies.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || undefined;
  }
  return undefined;
}

export function createCsrfTokens(options: { fetchImpl?: typeof fetch; cookies?: () => string; timeoutMs?: number } = {}): CsrfTokens {
  const doFetch = options.fetchImpl ?? browserFetch;
  const cookies = options.cookies ?? (() => document.cookie);
  let fetching: Promise<void> | undefined;

  const load = () => {
    fetching ??= doFetch('/auth/csrf', { headers: { 'X-Request-Id': requestId() }, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 15_000) })
      .then(() => undefined, () => undefined) // no cookie then: the write is refused with CSRF_INVALID and shown
      .finally(() => {
        fetching = undefined;
      });
    return fetching;
  };

  return {
    current: () => readCookie('XSRF-TOKEN', cookies()),
    renew: load,
  };
}

function retryAfter(response: Response): number | undefined {
  const n = Number(response.headers.get('Retry-After') ?? NaN);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const doFetch = options.fetchImpl ?? browserFetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function send<T>(method: string, path: string, body: unknown, query: Query | undefined, callOptions: RequestOptions | undefined): Promise<T> {
    const write = method !== 'GET' && !callOptions?.savesNothing;
    const unknownText = callOptions?.idempotencyKey ? SEND_AGAIN_MESSAGE : OUTCOME_UNKNOWN_MESSAGE;
    const noAnswer = (message: string) => new AppError(0, `${message} ${write ? unknownText : TRY_LATER}`, [], { outcomeUnknown: write });
    const csrf = method !== 'GET' ? options.csrf?.current() : undefined;
    const id = requestId();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), callOptions?.timeoutMs ?? timeoutMs);
    let response: Response;
    try {
      response = await doFetch(path + toQueryString(query), {
        method,
        headers: {
          Accept: 'application/json',
          'X-Request-Id': id,
          ...(csrf ? { 'X-XSRF-TOKEN': csrf } : {}),
          ...(callOptions?.idempotencyKey ? { 'Idempotency-Key': callOptions.idempotencyKey } : {}),
          ...(callOptions?.expectedUser ? { 'X-Expected-User': callOptions.expectedUser } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'manual', // no OMS endpoint redirects; following one could send a body somewhere else
        signal: controller.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      throw noAnswer(aborted ? NO_ANSWER_IN_TIME : 'No connection to the server.');
    }

    // The timeout also covers reading the body.
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw noAnswer(NO_ANSWER_IN_TIME);
    } finally {
      clearTimeout(timer);
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new AppError(502, `${UNAVAILABLE} (request ${id.slice(0, 8)}). ${TRY_LATER}`);
    }
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      const err = (typeof data === 'object' && data !== null ? data : {}) as ErrorResponse;
      const code = err.code ?? undefined;
      const status = response.status;
      const info = { code, retryAfterSeconds: retryAfter(response) };
      const fallback = STATUS_TEXT[status] ?? (status >= 500 ? UNAVAILABLE : `Error ${status}`);
      if (status === 401 && code === 'UNAUTHENTICATED') throw new AppError(401, NOT_SENT_AGAIN.same, [], info);
      // 4xx messages from the services are written for users (e.g. "Merchant code already exists");
      // 5xx messages may be raw exception text, so they are replaced by a generic one plus the request id.
      if (status < 500) throw new AppError(status, err.error || fallback, err.errors ?? [], info);
      if (code !== undefined && NOT_EXECUTED.has(code)) throw new AppError(status, 'The system is busy. Nothing was saved. Try again in a moment.', [], info);
      const outcomeUnknown = write && !(callOptions?.busyWithoutCode && status === 503 && code === undefined);
      throw new AppError(status, `${fallback} (request ${id.slice(0, 8)}). ${outcomeUnknown ? unknownText : TRY_LATER}`, [], { ...info, outcomeUnknown, requestId: id.slice(0, 8) });
    }
    return data as T;
  }

  /**
   * Repeats a call at most once per reason, and only when the first one was not executed (or is a GET). A `/v1` write goes
   * out only while the user who started it is the one signed in.
   */
  async function request<T>(method: string, path: string, body?: unknown, query?: Query, callOptions?: RequestOptions): Promise<T> {
    const { csrf, session } = options;
    const sentAs = session?.currentUserId();
    const done = new Set<'csrf' | 'session' | 'wait'>();
    const confirmSender = async () => {
      const now = await session?.senderNow(sentAs);
      if (now === undefined || now === 'same') return;
      if (now === 'unknown') throw new AppError(503, NOT_SENT_AGAIN.unknown, [], { code: 'AUTH_UNAVAILABLE' });
      throw new AppError(401, NOT_SENT_AGAIN[now], [], { code: 'UNAUTHENTICATED' });
    };
    // The token changes when someone signs in or out: without one, or with a refused one, the user may have changed too.
    const renewCsrf = async () => {
      await csrf?.renew();
      await confirmSender();
    };
    if (method !== 'GET' && csrf && !csrf.current()) await renewCsrf();
    for (;;) {
      try {
        return await send<T>(method, path, body, query, callOptions);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        if (e.code === 'CSRF_INVALID' && csrf && !done.has('csrf')) {
          done.add('csrf');
          await renewCsrf();
        } else if (e.code === 'UNAUTHENTICATED' && session && !done.has('session')) {
          done.add('session');
          await confirmSender();
        } else if (method === 'GET' && e.status === 503 && e.retryAfterSeconds !== undefined && e.retryAfterSeconds <= SHORT_WAIT_SECONDS && !done.has('wait')) {
          done.add('wait');
          await sleep(e.retryAfterSeconds * 1000);
        } else throw e;
      }
    }
  }

  return {
    get: (path, query) => request('GET', path, undefined, query),
    post: (path, body, query, callOptions) => request('POST', path, body, query, callOptions),
    put: (path, body, callOptions) => request('PUT', path, body, undefined, callOptions),
    delete: (path, callOptions) => request('DELETE', path, undefined, undefined, callOptions),
  };
}
