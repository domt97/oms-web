import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createAuthAdapter } from './http/auth/authService';
import { createCsrfTokens, createHttpClient } from './http/client';
import { createProfileAdapter } from './http/customer/customerService';

interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
const refuse = (status: number, code?: string) => json(status, { status, error: 'server text', code });
const lans = { customerId: 'u1', name: 'Lan', phone: '+84901234567', revision: 'r1' };
const ME = '/v1/customer/me';

function setup(routes: Record<string, (call: Call, nth: number) => Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? 'GET', path: String(input), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const key = `${call.method} ${call.path}`;
    if (!routes[key]) throw new Error(`unexpected ${key}`);
    return routes[key](call, calls.filter((c) => `${c.method} ${c.path}` === key).length);
  }) as typeof fetch;
  const csrf = createCsrfTokens({ fetchImpl, cookies: () => 'XSRF-TOKEN=t1' });
  const auth = createAuthAdapter(createHttpClient({ fetchImpl, csrf }));
  const http = createHttpClient({ fetchImpl, csrf, session: auth.session, sleep: async () => {} });
  let changed = 0;
  const profile = createProfileAdapter(http, () => changed++);
  return { calls, auth, profile, changed: () => changed, of: (method: string) => calls.filter((c) => c.method === method && c.path === ME) };
}
const code = (c: string) => (e: AppError) => e.code === c;

describe('the own profile', () => {
  it('is read; only "no profile yet" reads as none', async () => {
    assert.deepEqual(await setup({ [`GET ${ME}`]: () => json(200, lans) }).profile.get('u1'), lans);
    assert.equal(await setup({ [`GET ${ME}`]: () => refuse(404, 'CUSTOMER_PROFILE_NOT_FOUND') }).profile.get('u1'), undefined);
    await assert.rejects(setup({ [`GET ${ME}`]: () => refuse(404, 'NOT_FOUND') }).profile.get('u1'));
    await assert.rejects(setup({ [`GET ${ME}`]: () => refuse(404) }).profile.get('u1'));
  });
  it('never gives the profile of whoever signed in meanwhile', async () => {
    const t = setup({ [`GET ${ME}`]: () => json(200, { ...lans, customerId: 'u2', name: 'Minh' }), [`PUT ${ME}`]: () => json(200, { ...lans, customerId: 'u2', name: 'Minh' }) });
    await assert.rejects(t.profile.get('u1'), code('SIGNED_IN_USER_CHANGED'));
    assert.equal(t.changed(), 1);
    await assert.rejects(t.profile.save('u1', lans), code('SIGNED_IN_USER_CHANGED'));
    assert.equal(t.changed(), 2);
  });
  it('a write names the user of the page, and the revision only when there is one', async () => {
    const t = setup({ [`PUT ${ME}`]: () => json(200, lans), [`DELETE ${ME}`]: () => json(204) });
    await t.profile.save('u1', { name: 'Lan', phone: '+84901234567' });
    await t.profile.save('u1', { name: 'Lan', phone: '+84901234567' }, 'r1');
    await t.profile.remove('u1');
    assert.deepEqual(t.of('PUT').map((c) => c.body), [{ name: 'Lan', phone: '+84901234567' }, { name: 'Lan', phone: '+84901234567', revision: 'r1' }]);
    assert.ok([...t.of('PUT'), ...t.of('DELETE')].every((c) => c.headers.get('X-Expected-User') === 'u1'));
    assert.equal(t.of('DELETE')[0].body, undefined);
  });
  it('the repeat after a refused CSRF token names the user again', async () => {
    const t = setup({
      'GET /auth/me': () => json(200, { userId: 'u1', displayName: 'lan' }),
      'GET /auth/csrf': () => json(204),
      [`PUT ${ME}`]: (_, nth) => (nth === 1 ? refuse(403, 'CSRF_INVALID') : json(200, lans)),
    });
    await t.auth.refresh();
    await t.profile.save('u1', lans);
    assert.deepEqual(t.of('PUT').map((c) => c.headers.get('X-Expected-User')), ['u1', 'u1']);
  });
  it('a write refused for another user is reported; other refusals are not', async () => {
    const t = setup({ [`DELETE ${ME}`]: () => refuse(409, 'SIGNED_IN_USER_CHANGED'), [`PUT ${ME}`]: () => refuse(409, 'PROFILE_CHANGED') });
    await assert.rejects(t.profile.remove('u1'), code('SIGNED_IN_USER_CHANGED'));
    await assert.rejects(t.profile.save('u1', lans, 'r0'), code('PROFILE_CHANGED'));
    assert.equal(t.changed(), 1);
  });
  it('tells a save that surely did nothing from one nobody knows about', async () => {
    const outcome = async (res: Response) => {
      try {
        await setup({ 'GET /auth/me': () => json(200, { userId: 'u1', displayName: 'lan' }), [`PUT ${ME}`]: () => res }).profile.save('u1', lans);
      } catch (e) {
        return (e as AppError).outcomeUnknown;
      }
      return 'saved';
    };
    assert.equal(await outcome(refuse(503, 'AUTH_UNAVAILABLE')), false);
    assert.equal(await outcome(refuse(503, 'CUSTOMER_BUSY')), true);
    assert.equal(await outcome(refuse(500, 'INTERNAL_ERROR')), true);
  });
});
