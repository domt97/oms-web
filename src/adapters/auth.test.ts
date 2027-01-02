import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createAuthAdapter, PASSWORD_TIMEOUT_MS, type AuthChannel, type AuthSignal } from './http/auth/authService';
import { createCsrfTokens, createHttpClient, OUTCOME_UNKNOWN_MESSAGE, readCookie } from './http/client';
import { createPresignedUploader } from './http/s3/uploader';
import { createImportUploadClient, createMembershipAdapter, IMPORT_BUSY_MESSAGE } from './http/stores/storesService';
import { toStore } from './http/stores/mappers';
import { createLocalWorkspace } from './local/localAdapters';

interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}
type Answer = Response | Promise<Response>;
const json = (status: number, body?: unknown, headers: Record<string, string> = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
const refuse = (status: number, code?: string, headers?: Record<string, string>) => json(status, { status, error: 'server text', code }, headers);
const lan = { userId: 'u1', displayName: 'lan' };
const minh = { userId: 'u2', displayName: 'minh' };
const tick = () => new Promise((r) => setTimeout(r, 5));
function gate<T>() {
  let open!: (v: T) => void;
  const promise = new Promise<T>((r) => (open = r));
  return { promise, open };
}

/** A gateway answering by "METHOD path"; every call is recorded. */
function setup(routes: Record<string, (call: Call, nth: number) => Answer>, channel?: AuthChannel, foreignChangeLimitMs?: number) {
  const calls: Call[] = [];
  const jar = { cookies: 'other=1; XSRF-TOKEN=t1' };
  const slept: number[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? 'GET', path: String(input).split('?')[0], headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const key = `${call.method} ${call.path}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected ${key}`);
    return route(call, calls.filter((c) => `${c.method} ${c.path}` === key).length);
  }) as typeof fetch;
  const csrf = createCsrfTokens({ fetchImpl, cookies: () => jar.cookies });
  const auth = createAuthAdapter(createHttpClient({ fetchImpl, csrf }), { channel, foreignChangeLimitMs });
  const http = createHttpClient({
    fetchImpl,
    csrf,
    session: auth.session,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
  const count = (key: string) => calls.filter((c) => `${c.method} ${c.path}` === key).length;
  return { calls, jar, auth, http, slept, count };
}

function fakeChannel() {
  const sent: AuthSignal[] = [];
  let listener: (s: AuthSignal) => void = () => {};
  const channel: AuthChannel = { post: (s) => sent.push(s), listen: (l) => (listener = l) };
  return { sent, channel, receive: (s: AuthSignal) => listener(s) };
}

describe('CSRF token', () => {
  it('goes on every write, read from the cookie each time, and never on a GET', async () => {
    const t = setup({ 'POST /v1/a': () => json(200, {}), 'PUT /v1/a': () => json(200, {}), 'GET /v1/a': () => json(200, {}) });
    await t.http.post('/v1/a', {});
    t.jar.cookies = 'XSRF-TOKEN=t2';
    await t.http.put('/v1/a', {});
    await t.http.get('/v1/a');
    assert.deepEqual(t.calls.map((c) => c.headers.get('X-XSRF-TOKEN')), ['t1', 't2', null]);
  });
  it('is fetched once for concurrent writes when the browser has none', async () => {
    const t = setup({
      'GET /auth/me': () => json(200, lan),
      'GET /auth/csrf': async () => {
        await tick();
        t.jar.cookies = 'XSRF-TOKEN=new';
        return json(204);
      },
      'POST /v1/a': () => json(200, {}),
    });
    await t.auth.refresh();
    t.jar.cookies = '';
    await Promise.all([t.http.post('/v1/a', {}), t.http.post('/v1/a', {})]);
    assert.equal(t.count('GET /auth/csrf'), 1);
    assert.deepEqual(t.calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('X-XSRF-TOKEN')), ['new', 'new']);
  });
  it('CSRF_INVALID: repeated with the new token when the same user is still signed in', async () => {
    const t = setup({
      'GET /auth/me': () => json(200, lan),
      'GET /auth/csrf': () => json(204),
      'POST /v1/a': (_c, n) => {
        t.jar.cookies = 'XSRF-TOKEN=t2'; // it changed under the first call
        return n === 1 ? refuse(403, 'CSRF_INVALID') : json(200, 'done');
      },
    });
    await t.auth.refresh();
    assert.equal(await t.http.post('/v1/a', {}), 'done');
    assert.deepEqual(t.calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('X-XSRF-TOKEN')), ['t1', 't2']);
  });
  it('CSRF_INVALID after someone else signed in: the write is not sent again', async () => {
    const t = setup({ 'GET /auth/me': (_c, n) => json(200, n === 1 ? lan : minh), 'GET /auth/csrf': () => json(204), 'POST /v1/a': () => refuse(403, 'CSRF_INVALID') });
    await t.auth.refresh();
    await assert.rejects(t.http.post('/v1/a', {}), (e: AppError) => e.message.includes('Someone else'));
    assert.equal(t.count('POST /v1/a'), 1);
  });
  it('someone else signs in while the token is fetched: the write is never sent', async () => {
    const t = setup({
      'GET /auth/me': (_c, n) => json(200, n === 1 ? lan : minh),
      'GET /auth/csrf': () => {
        t.jar.cookies = 'XSRF-TOKEN=of-minh';
        return json(204);
      },
      'POST /v1/a': () => json(200),
    });
    await t.auth.refresh();
    t.jar.cookies = '';
    await assert.rejects(t.http.post('/v1/a', {}), (e: AppError) => e.status === 401);
    assert.equal(t.count('POST /v1/a'), 0);
  });
  it('CSRF_INVALID twice is shown, on /auth calls too', async () => {
    const t = setup({ 'GET /auth/csrf': () => json(204), 'POST /auth/login': () => refuse(403, 'CSRF_INVALID') });
    await assert.rejects(t.auth.login('a', 'b'), (e: AppError) => e.code === 'CSRF_INVALID');
    assert.equal(t.count('POST /auth/login'), 2);
    assert.equal(t.count('GET /auth/csrf'), 1);
  });
  it('never goes to file storage', async () => {
    let headers = new Headers();
    const fetchImpl = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      headers = new Headers(init?.headers);
      return json(200);
    }) as typeof fetch;
    await createPresignedUploader({ fetchImpl }).put({ uploadUrl: 'https://files.example/x', method: 'PUT', headers: { 'Content-Type': 'a/b' } }, new Blob(['x']));
    assert.deepEqual([...headers.keys()], ['content-type']);
  });
  it('reads the exact cookie name', () => {
    assert.equal(readCookie('XSRF-TOKEN', 'MY-XSRF-TOKEN=a; XSRF-TOKEN=b=c'), 'b=c');
    assert.equal(readCookie('XSRF-TOKEN', ''), undefined);
  });
});

describe('a 401 on a /v1 call', () => {
  const ended = () => refuse(401, 'UNAUTHENTICATED');
  it('same user still signed in: repeats once, a write too', async () => {
    const t = setup({ 'GET /auth/me': () => json(200, lan), 'POST /v1/a': (_c, n) => (n === 1 ? ended() : json(200, { ok: 1 })) });
    await t.auth.refresh();
    assert.deepEqual(await t.http.post('/v1/a', { x: 1 }), { ok: 1 });
    assert.deepEqual(t.calls.filter((c) => c.method === 'POST').map((c) => c.body), [{ x: 1 }, { x: 1 }]);
  });
  it('does not loop when the repeat is refused too', async () => {
    const t = setup({ 'GET /auth/me': () => json(200, lan), 'GET /v1/a': ended });
    await t.auth.refresh();
    await assert.rejects(t.http.get('/v1/a'), (e: AppError) => e.status === 401);
    assert.equal(t.count('GET /v1/a'), 2);
  });
  it('someone else signed in: never repeated in their name', async () => {
    const t = setup({ 'GET /auth/me': (_c, n) => json(200, n === 1 ? lan : minh), 'POST /v1/a': ended });
    await t.auth.refresh();
    await assert.rejects(t.http.post('/v1/a', {}), (e: AppError) => e.status === 401);
    assert.equal(t.count('POST /v1/a'), 1);
    assert.deepEqual(t.auth.get(), { status: 'signedIn', user: minh });
  });
  it('session over: expired, one /auth/me for concurrent calls', async () => {
    const t = setup({ 'GET /auth/me': (_c, n) => (n === 1 ? json(200, lan) : tick().then(ended)), 'GET /v1/a': ended, 'GET /v1/b': ended });
    await t.auth.refresh();
    await Promise.allSettled([t.http.get('/v1/a'), t.http.get('/v1/b')]);
    assert.equal(t.count('GET /auth/me'), 2);
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'expired', heldUser: lan });
  });
  it('an outage never signs out', async () => {
    const t = setup({ 'GET /auth/me': (_c, n) => (n === 1 ? json(200, lan) : refuse(503, 'AUTH_UNAVAILABLE')), 'GET /v1/a': ended, 'GET /v1/b': () => refuse(503, 'AUTH_UNAVAILABLE') });
    await t.auth.refresh();
    await assert.rejects(t.http.get('/v1/a'), (e: AppError) => e.status === 503 && !e.message.includes('not signed in'));
    await assert.rejects(t.http.get('/v1/b'));
    await t.auth.refresh();
    assert.equal(t.auth.get().status, 'signedIn');
  });
  it('waits for a password change in this tab, then repeats', async () => {
    const answer = gate<Response>();
    const t = setup({ 'GET /auth/me': () => json(200, lan), 'POST /auth/password': () => answer.promise, 'GET /v1/a': (_c, n) => (n === 1 ? ended() : json(200, 'ok')) });
    await t.auth.refresh();
    const change = t.auth.changePassword('a', 'b');
    const read = t.http.get('/v1/a');
    await tick();
    assert.equal(t.count('GET /auth/me'), 1); // not asked while the change runs
    answer.open(json(200, { signedIn: true, otherSessionsSignedOut: true }));
    assert.equal(await read, 'ok');
    await change;
  });
  it('waits for a password change in another tab; a tab that vanished is not waited for', async () => {
    for (const endAnnounced of [true, false]) {
      const c = fakeChannel();
      const t = setup({ 'GET /auth/me': () => json(200, lan), 'GET /v1/a': (_c, n) => (n === 1 ? ended() : json(200, 'ok')) }, c.channel, endAnnounced ? 60_000 : 30);
      await t.auth.refresh();
      c.receive('change-start');
      const read = t.http.get('/v1/a');
      await tick();
      assert.equal(t.count('GET /auth/me'), 1);
      if (endAnnounced) c.receive('change-end');
      assert.equal(await read, 'ok');
    }
  });
});

describe('signing in and out', () => {
  it('login, logout: state, signals, and the password only in the request body', async () => {
    const c = fakeChannel();
    const t = setup({ 'POST /auth/login': () => json(200, { ...lan, extra: 'x' }), 'POST /auth/logout': () => json(204) }, c.channel);
    await t.auth.login('lan', 'secret-password');
    assert.deepEqual(t.auth.get(), { status: 'signedIn', user: lan });
    await t.auth.logout();
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'left', othersMayBeSignedIn: false });
    assert.deepEqual(c.sent, ['signed-in', 'signed-out']);
    assert.ok(!t.calls.some((x) => x.path.includes('secret')));
  });
  it('a refused sign-in is not a lost session', async () => {
    const t = setup({ 'POST /auth/login': () => refuse(401, 'INVALID_CREDENTIALS') });
    await assert.rejects(t.auth.login('lan', 'x'), (e: AppError) => e.code === 'INVALID_CREDENTIALS');
    assert.equal(t.count('POST /auth/login'), 1);
    assert.equal(t.auth.get().status, 'unknown');
  });
  it('a late "signed in" answer does not undo a sign-out', async () => {
    const slow = gate<Response>();
    const t = setup({ 'GET /auth/me': (_c, n) => (n === 1 ? json(200, lan) : n === 2 ? slow.promise : refuse(401, 'UNAUTHENTICATED')), 'POST /auth/logout': () => json(204) });
    await t.auth.refresh();
    const late = t.auth.refresh();
    await tick();
    await t.auth.logout();
    slow.open(json(200, lan));
    await late;
    assert.equal(t.count('GET /auth/me'), 3); // asked again
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'left', othersMayBeSignedIn: false });
  });
  it('a sign-out without an answer that worked is a sign-out', async () => {
    const t = setup({ 'GET /auth/me': (_c, n) => (n === 1 ? json(200, lan) : refuse(401, 'UNAUTHENTICATED')), 'POST /auth/logout': () => Promise.reject(new TypeError('down')) });
    await t.auth.refresh();
    await t.auth.logout();
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'left', othersMayBeSignedIn: false });
  });
  it('a failed sign-out keeps the user signed in', async () => {
    const t = setup({ 'GET /auth/me': () => json(200, lan), 'POST /auth/logout': () => Promise.reject(new TypeError('down')) });
    await t.auth.refresh();
    await assert.rejects(t.auth.logout());
    assert.equal(t.auth.get().status, 'signedIn');
  });
  it('follows other tabs: sign-out at once, sign-in by asking; a tab that never asked stays quiet', async () => {
    const c = fakeChannel();
    const t = setup({ 'GET /auth/me': (_c, n) => json(200, n === 1 ? lan : minh) }, c.channel);
    c.receive('signed-in');
    await tick();
    assert.equal(t.calls.length, 0);
    await t.auth.refresh();
    c.receive('signed-out');
    assert.equal(t.auth.get().status, 'signedOut');
    c.receive('signed-in');
    await tick();
    assert.deepEqual(t.auth.get(), { status: 'signedIn', user: minh });
  });
  it('sign out everywhere: 204 leaves; 401 asks what became of the session and is not repeated', async () => {
    const ok = setup({ 'POST /auth/sign-out-everywhere': () => json(204) });
    await ok.auth.signOutEverywhere();
    assert.equal(ok.auth.get().status, 'signedOut');
    const t = setup({ 'GET /auth/me': () => json(200, lan), 'POST /auth/sign-out-everywhere': () => refuse(401, 'UNAUTHENTICATED') });
    await assert.rejects(t.auth.signOutEverywhere());
    assert.equal(t.count('POST /auth/sign-out-everywhere'), 1);
    assert.equal(t.auth.get().status, 'signedIn');
  });
});

describe('changing the password', () => {
  const start = async (answer: () => Answer, me: (n: number) => Response = () => json(200, lan)) => {
    const c = fakeChannel();
    const t = setup({ 'GET /auth/me': (_c, n) => me(n), 'POST /auth/password': answer, 'POST /auth/logout': () => json(204) }, c.channel);
    await t.auth.refresh();
    return { ...t, sent: c.sent, receive: c.receive };
  };
  it('changed: stays signed in and tells the other tabs start and end', async () => {
    const t = await start(() => json(200, { signedIn: true, otherSessionsSignedOut: false }));
    assert.deepEqual(await t.auth.changePassword('a', 'b'), { signedIn: true, otherSessionsSignedOut: false });
    assert.equal(t.auth.get().status, 'signedIn');
    assert.deepEqual(t.sent, ['change-start', 'change-end']);
  });
  it('changed, but signed out: says so, with the other sessions', async () => {
    const t = await start(() => json(200, { signedIn: false, otherSessionsSignedOut: false }));
    await t.auth.changePassword('a', 'b');
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'passwordChanged', othersMayBeSignedIn: true });
  });
  it('not changed: keeps the session', async () => {
    const t = await start(() => refuse(422, 'CURRENT_PASSWORD_INVALID'));
    await assert.rejects(t.auth.changePassword('a', 'b'), (e: AppError) => e.code === 'CURRENT_PASSWORD_INVALID');
    assert.equal(t.auth.get().status, 'signedIn');
    assert.equal(t.count('POST /auth/logout'), 0);
  });
  it('no clear answer: treated as PASSWORD_CHANGE_UNKNOWN, signed out, never sent again', async () => {
    for (const [answer, logouts] of [[() => refuse(503, 'PASSWORD_CHANGE_UNKNOWN'), 0], [() => refuse(500), 1], [() => Promise.reject(new TypeError('down')), 1]] as Array<[() => Answer, number]>) {
      const t = await start(answer);
      await assert.rejects(t.auth.changePassword('a', 'b'), (e: AppError) => e.code === 'PASSWORD_CHANGE_UNKNOWN');
      assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'passwordUnknown', othersMayBeSignedIn: false });
      assert.equal(t.count('POST /auth/password'), 1);
      assert.equal(t.count('POST /auth/logout'), logouts); // the gateway ended it itself when it says "unknown"
    }
  });
  it('no clear answer after someone signed in in another tab: their session is not ended', async () => {
    const answer = gate<Response>();
    const t = await start(() => answer.promise, (n) => json(200, n === 1 ? lan : minh));
    const change = assert.rejects(t.auth.changePassword('a', 'b'));
    await tick();
    t.receive('signed-out');
    t.receive('signed-in');
    answer.open(refuse(504, 'GATEWAY_TIMEOUT'));
    await change;
    assert.equal(t.count('POST /auth/logout'), 0);
    assert.deepEqual(t.auth.get(), { status: 'signedIn', user: minh });
  });
  it('signed out in another tab while the change ran: the sign-out wins over the new session', async () => {
    const answer = gate<Response>();
    const t = await start(() => answer.promise);
    const change = t.auth.changePassword('a', 'b');
    await tick();
    t.receive('signed-out');
    answer.open(json(200, { signedIn: true, otherSessionsSignedOut: true }));
    await change;
    assert.equal(t.count('POST /auth/logout'), 1);
    assert.equal(t.auth.get().status, 'signedOut');
  });
  it('changed, but signed out, while another tab tried too: still says "changed"', async () => {
    const answer = gate<Response>();
    const t = await start(() => answer.promise, (n) => (n === 1 ? json(200, lan) : refuse(401, 'UNAUTHENTICATED')));
    const change = t.auth.changePassword('a', 'b');
    t.receive('change-start');
    t.receive('change-end');
    answer.open(json(200, { signedIn: false, otherSessionsSignedOut: false }));
    await change;
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'passwordChanged', othersMayBeSignedIn: true });
  });
  it('an old sign-out does not end the session of a later change', async () => {
    const t = await start(() => json(200, { signedIn: true, otherSessionsSignedOut: true }));
    t.receive('signed-out');
    await t.auth.refresh(); // the browser does have a session after all
    await t.auth.changePassword('a', 'b');
    assert.equal(t.count('POST /auth/logout'), 0);
    assert.equal(t.auth.get().status, 'signedIn');
  });
  it('a change that fails in another tab does not end the wait for this one', async () => {
    const answer = gate<Response>();
    const t = await start(() => answer.promise);
    const change = t.auth.changePassword('a', 'b');
    t.receive('change-start');
    t.receive('change-end');
    await tick();
    assert.equal(t.count('GET /auth/me'), 1);
    answer.open(json(200, { signedIn: true, otherSessionsSignedOut: true }));
    await change;
    assert.equal(t.auth.get().status, 'signedIn');
  });
  it('a 401 is not repeated: /auth/me decides', async () => {
    const t = await start(() => refuse(401, 'UNAUTHENTICATED'), (n) => (n === 1 ? json(200, lan) : refuse(401, 'UNAUTHENTICATED')));
    await assert.rejects(t.auth.changePassword('a', 'b'), (e: AppError) => e.status === 401);
    assert.equal(t.count('POST /auth/password'), 1);
    assert.deepEqual(t.auth.get(), { status: 'signedOut', reason: 'expired', heldUser: lan });
  });
  it('has its own timeout, longer than the client default', async () => {
    assert.equal(PASSWORD_TIMEOUT_MS, 30_000);
    const fetchImpl = ((_u: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const t = setTimeout(() => resolve(json(200, { signedIn: true, otherSessionsSignedOut: true })), 60);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new DOMException('aborted', 'AbortError'));
        });
      })) as typeof fetch;
    const auth = createAuthAdapter(createHttpClient({ fetchImpl, timeoutMs: 10 }));
    assert.equal((await auth.changePassword('a', 'b')).signedIn, true);
  });
});

describe('failures of /v1 calls', () => {
  const failWith = (r: () => Answer) => setup({ 'POST /v1/a': r, 'GET /v1/a': r });
  it('says when a write may have been done, and when it was not', async () => {
    for (const r of [() => refuse(503, 'SERVICE_UNAVAILABLE'), () => refuse(504, 'GATEWAY_TIMEOUT'), () => refuse(500), () => Promise.reject(new TypeError('down'))]) {
      await assert.rejects(failWith(r).http.post('/v1/a', {}), (e: AppError) => e.outcomeUnknown && e.message.includes(OUTCOME_UNKNOWN_MESSAGE));
      await assert.rejects(failWith(r).http.get('/v1/a'), (e: AppError) => !e.outcomeUnknown && !e.message.includes(OUTCOME_UNKNOWN_MESSAGE));
    }
    await assert.rejects(failWith(() => refuse(503)).http.post('/v1/a', {}), (e: AppError) => e.outcomeUnknown); // e.g. a proxy's page
    for (const code of ['AUTH_UNAVAILABLE', 'MEMBER_BUSY', 'ORDER_BUSY']) {
      await assert.rejects(failWith(() => refuse(503, code)).http.post('/v1/a', {}), (e: AppError) => !e.outcomeUnknown, String(code));
    }
  });
  it('is told in words a shopper understands, without the text of the server', async () => {
    const answers = [302, 500, 502, 503, 504, 520].map((status) => () => json(status, { status, error: 'java.lang.IllegalStateException' }));
    for (const r of [...answers, () => Promise.reject(new TypeError('down')), () => Promise.reject(new DOMException('aborted', 'AbortError'))]) {
      for (const call of [failWith(r).http.get('/v1/a'), failWith(r).http.post('/v1/a', {})]) {
        await assert.rejects(call, (e: AppError) => /^[A-Z].*\.$/.test(e.message) && !/backend|service|java|redirect|error \d|\.\./i.test(e.message));
      }
    }
    await assert.rejects(failWith(() => refuse(503)).http.get('/v1/a'), (e: AppError) => e.message === `This is not available right now (request ${e.requestId}). Please try again in a moment.`);
  });
  it('waits for a short Retry-After on a GET, once; never on a write', async () => {
    const t = failWith(() => refuse(503, 'AUTH_UNAVAILABLE', { 'Retry-After': '2' }));
    await assert.rejects(t.http.get('/v1/a'), (e: AppError) => e.retryAfterSeconds === 2);
    await assert.rejects(t.http.post('/v1/a', {}));
    assert.deepEqual(t.slept, [2000]);
    assert.equal(t.count('POST /v1/a'), 1);
    const long = failWith(() => refuse(503, 'SERVICE_UNAVAILABLE', { 'Retry-After': '5' }));
    await assert.rejects(long.http.get('/v1/a'));
    assert.equal(long.count('GET /v1/a'), 1);
  });
  it('refuses a redirect', async () => {
    await assert.rejects(failWith(() => json(302, undefined, { Location: 'https://evil.example' })).http.get('/v1/a'), (e: AppError) => e.status === 502);
  });
  it('"server busy with imports" is only stores-service\'s own 503', async () => {
    const run = (code?: string) => createImportUploadClient(createHttpClient({ fetchImpl: (async () => refuse(503, code)) as typeof fetch })).startImport('m', 's', 'f.xlsx');
    await assert.rejects(run(), (e: AppError) => e.message === IMPORT_BUSY_MESSAGE);
    await assert.rejects(run('SERVICE_UNAVAILABLE'), (e: AppError) => e.message !== IMPORT_BUSY_MESSAGE);
  });
});

describe('memberships and stores', () => {
  it('maps pages and passes the cursor', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return urls.length === 1
        ? json(200, { items: [{ memberId: 'x', merchantId: 'm1', merchantName: 'Phở Lan', role: 'OWNER' }], nextAfter: 'c1' })
        : json(200, { items: [{ storeId: 's1', code: 'Q1', name: 'Quận 1', status: 'ACTIVE' }], nextAfter: null });
    }) as typeof fetch;
    const port = createMembershipAdapter(createHttpClient({ fetchImpl }));
    assert.deepEqual(await port.mine(), { items: [{ memberId: 'x', merchantId: 'm1', merchantName: 'Phở Lan', role: 'OWNER' }], next: 'c1' });
    assert.deepEqual(await port.stores('m1', 'c2'), { items: [{ id: 's1', code: 'Q1', name: 'Quận 1', status: 'ACTIVE' }], next: undefined });
    assert.deepEqual(urls, ['/v1/store/me/memberships?pageSize=50', '/v1/store/merchants/m1/stores?pageSize=50&after=c2']);
  });
  it('reads a store without an owner id', () => {
    const base = { id: 's', merchantId: 'm', name: 'n', code: 'c', status: 'ACTIVE' as const, createdAt: '', updatedAt: '' };
    assert.equal(toStore(base).ownerId, null);
    assert.equal(toStore({ ...base, ownerId: null }).ownerId, null);
  });
});

describe('browser storage', () => {
  const data = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  beforeEach(() => {
    data.clear();
    const fake = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  it('and the console get nothing from signing in, changing the password and signing out', async (test) => {
    const consoleCalls = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => test.mock.method(console, m, () => {}));
    const t = setup({ 'POST /auth/login': () => json(200, lan), 'POST /auth/password': () => json(200, { signedIn: true, otherSessionsSignedOut: true }), 'POST /auth/logout': () => json(204) });
    await t.auth.login('lan', 'p');
    await t.auth.changePassword('p', 'q');
    await t.auth.logout();
    assert.equal(data.size, 0);
    assert.equal(consoleCalls.reduce((n, c) => n + c.mock.callCount(), 0), 0);
  });
  it('moves the workspace to version 2 without the merchants; cart and orders are untouched', () => {
    const st = { id: 's1', merchantId: 'm1', code: 'Q1', name: 'Quận 1' };
    data.set('oms-web:v1:seller-workspace', JSON.stringify({ currentMerchantId: 'm1', merchants: [{ id: 'm1', code: 'A', name: 'A' }], stores: [st] }));
    data.set('oms-web:v1:cart:u1', '[1]');
    assert.deepEqual(createLocalWorkspace().get(), { stores: [st], closures: {} });
    assert.deepEqual([...data.keys()].sort(), ['oms-web:v1:cart:u1', 'oms-web:v1:seller-workspace-2']);
    assert.deepEqual(createLocalWorkspace().get().stores, [st]);
  });
  it('survives a broken old workspace', () => {
    data.set('oms-web:v1:seller-workspace', '{nope');
    assert.deepEqual(createLocalWorkspace().get(), { stores: [], closures: {} });
  });
});
