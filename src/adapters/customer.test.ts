import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AuthState } from '../domain/auth';
import type { CartLine } from '../domain/cart';
import type { AppError } from '../domain/errors';
import { createAuthAdapter } from './http/auth/authService';
import { createCsrfTokens, createHttpClient } from './http/client';
import { createProfileAdapter } from './http/customer/customerService';
import { createLocalCart, createLocalOrders, forgetMockShoppers } from './local/localAdapters';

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

describe('cart and demo orders of the signed-in shopper', () => {
  const data = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  beforeEach(() => {
    data.clear();
    const fake = {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const lan = { userId: 'u1', displayName: 'lan' };
  const minh = { userId: 'u2', displayName: 'minh' };
  const tea: CartLine = { merchantId: 'm1', storeId: 's1', storeName: 'Shop', productId: 'p1', productName: 'Tea', skuId: 'k1', sku: 'TEA', price: 35000, currency: 'VND', quantity: 1 };
  function session(state: AuthState) {
    const listeners = new Set<() => void>();
    return {
      get: () => state,
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      become: (s: AuthState) => {
        state = s;
        listeners.forEach((l) => l());
      },
    };
  }

  it('another user never sees the cart; its owner finds it again', () => {
    const s = session({ status: 'signedIn', user: lan });
    const cart = createLocalCart(s);
    cart.add(tea, 5);
    s.become({ status: 'signedIn', user: minh });
    assert.deepEqual(cart.get(), []);
    s.become({ status: 'signedIn', user: lan });
    assert.equal(cart.get().length, 1);
  });
  it('is readable but closed while the session has ended, and refuses everything while nobody is known', () => {
    const s = session({ status: 'signedIn', user: lan });
    const cart = createLocalCart(s);
    cart.add(tea, 5);
    s.become({ status: 'signedOut', reason: 'expired', heldUser: lan });
    assert.equal(cart.get().length, 1);
    assert.throws(() => cart.add(tea, 5));
    s.become({ status: 'unknown' });
    assert.deepEqual(cart.get(), []);
    assert.throws(() => cart.add(tea, 5));
  });
  it('an order leaves no contact data in the browser', async () => {
    const s = session({ status: 'signedIn', user: lan });
    const cart = createLocalCart(s);
    cart.add(tea, 5);
    await createLocalOrders(s, cart).checkout({ customerId: 'u1', lines: cart.get(), delivery: { recipient: 'Lan Pham', phone: '0901234567', address: '12 Le Loi', note: 'ring twice' }, payment: 'COD' });
    assert.equal(data.has('oms-web:v1:orders:u1'), true);
    assert.doesNotMatch([...data.values()].join(), /Lan Pham|0901234567|Le Loi|ring twice/);
  });
  it('removes what the mock sign-in kept, and nothing else', () => {
    for (const k of ['session', 'cart:mock-0901234567', 'orders:mock-0901234567', 'cart:u1', 'orders:u1', 'seller-workspace-2']) data.set(`oms-web:v1:${k}`, '1');
    data.set('other-app:session', '1');
    forgetMockShoppers();
    assert.deepEqual([...data.keys()].sort(), ['oms-web:v1:cart:u1', 'oms-web:v1:orders:u1', 'oms-web:v1:seller-workspace-2', 'other-app:session']);
  });
});
