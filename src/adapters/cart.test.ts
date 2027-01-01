import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AuthState } from '../domain/auth';
import type { Cart } from '../domain/cart';
import { AppError } from '../domain/errors';
import { createCartAdapter } from './http/cart/cartService';
import { createCsrfTokens, createHttpClient } from './http/client';
import { createLocalOrders, forgetOldShopperData } from './local/localAdapters';

const ME = '/v1/cart/me';
const lan = { userId: 'u1', displayName: 'lan' };
const minh = { userId: 'u2', displayName: 'minh' };
const signedIn = (user = lan): AuthState => ({ status: 'signedIn', user });
const settle = () => new Promise((r) => setTimeout(r, 0));
const code = (c: string) => (e: AppError) => e.code === c;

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

interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
  answer: (status: number, body?: unknown, headers?: Record<string, string>) => void;
  lose: () => void;
}
const short = (over: Record<string, unknown> = {}) => ({ customerId: 'u1', cartId: 'c1', version: 1, itemCount: 2, lineCount: 1, ...over });
const none = { customerId: 'u1', cartId: null, version: null, itemCount: 0, lineCount: 0 };
const emptyCart = { ...none, status: null, stores: [], total: null, currency: null, checkoutBlocked: false, closedCart: null };
const lineAnswer = (over: Record<string, unknown> = {}) => ({
  lineId: 'l1', productId: 'p1', sku: 'TEA', productName: 'Tea', skuName: null, thumbnailUrl: null, quantity: 2, note: null, price: 35000, currency: 'VND', lineTotal: 70000, priceWhenAdded: 30000, availableQuantity: null, flags: ['PRICE_CHANGED'], blocked: false, ...over,
});

/** Every call waits until the test answers it. */
function setup(state: AuthState = signedIn()) {
  const calls: Call[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      calls.push({
        method: init?.method ?? 'GET',
        path: String(input),
        headers: new Headers(init?.headers),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        answer: (status, body, headers) => resolve(new Response(body === undefined ? null : JSON.stringify(body), { status, headers })),
        lose: () => reject(new TypeError('fetch failed')),
      });
    })) as typeof fetch;
  const auth = session(state);
  let changed = 0;
  const http = createHttpClient({ fetchImpl, csrf: createCsrfTokens({ fetchImpl, cookies: () => 'XSRF-TOKEN=t1' }), sleep: async () => {} });
  const cart = createCartAdapter(http, auth, () => changed++);
  return { calls, auth, cart, changed: () => changed };
}
const tea = { merchantId: 'm1', storeId: 's1', productId: 'p1', sku: 'TEA', quantity: 2 };

describe('the cart on the server', () => {
  it('maps the cart; what the server leaves open is missing, not null', async () => {
    const t = setup();
    const loading = t.cart.load('u1');
    t.calls[0].answer(200, {
      ...short(),
      status: 'CHECKING_OUT',
      stores: [{ merchantId: 'm1', storeId: 's1', storeName: 'Shop', flags: ['STORE_CLOSED'], blocked: true, currency: 'VND', subtotal: 70000, lines: [lineAnswer({ availableQuantity: 0 }), lineAnswer({ lineId: 'l2', note: '<b>ít</b> đá' })] }],
      total: 70000,
      currency: 'VND',
      checkoutBlocked: true,
      pricesDigest: 'd1',
      closedCart: null,
    });
    const c = await loading;
    assert.equal(c.pricesDigest, 'd1');
    assert.equal(`${t.calls[0].method} ${t.calls[0].path}`, `GET ${ME}`);
    assert.deepEqual([c.cartId, c.version, c.itemCount, c.total, c.checkoutBlocked, c.closedCart], ['c1', 1, 2, 70000, true, undefined]);
    assert.deepEqual([c.stores[0].flags, c.stores[0].blocked, c.stores[0].subtotal], [['STORE_CLOSED'], true, 70000]);
    assert.deepEqual(c.stores[0].lines.map((l) => l.availableQuantity), [0, undefined], '0 is a number, not "unknown"');
    assert.equal(c.stores[0].lines[0].skuName, undefined);
    assert.deepEqual(c.stores[0].lines.map((l) => l.note), [undefined, '<b>ít</b> đá']);
    assert.equal(c.status, 'CHECKING_OUT');
  });
  it('maps an empty cart and one closed after 7 days', async () => {
    const t = setup();
    const first = t.cart.load('u1');
    t.calls[0].answer(200, emptyCart);
    assert.deepEqual(await first, { cartId: undefined, version: undefined, itemCount: 0, status: undefined, lineCount: 0, stores: [], total: undefined, currency: undefined, checkoutBlocked: false, pricesDigest: undefined, closedCart: undefined });
    const second = t.cart.load('u1');
    t.calls[1].answer(200, { ...emptyCart, closedCart: { cartId: 'c0', closedAt: '2026-12-01T00:00:00Z', itemCount: 3 } });
    assert.deepEqual((await second).closedCart, { closedAt: '2026-12-01T00:00:00Z', itemCount: 3 });
  });
  it('every write names the user of the page and sends what the contract asks for', async () => {
    const t = setup();
    const add = t.cart.add('u1', tea, 'key-1');
    t.calls[0].answer(200, { ...short(), line: { lineId: 'l1', quantity: 99, atMaximum: true } });
    assert.deepEqual(await add, { quantity: 99, atMaximum: true });
    const set = t.cart.updateLine('u1', 'l1', { quantity: 3 });
    t.calls[1].answer(200, { ...short({ version: 2, itemCount: 3 }), line: { lineId: 'l1', quantity: 3, atMaximum: false } });
    assert.deepEqual(await set, { cartId: 'c1', version: 2, itemCount: 3 });
    const remove = t.cart.remove('u1', 'l1');
    t.calls[2].answer(200, short({ version: 3, itemCount: 0 }));
    assert.equal((await remove).version, 3);
    const clear = t.cart.clear('u1', 'c1', 3);
    t.calls[3].answer(200, none);
    await clear;
    assert.deepEqual(t.calls.map((c) => [c.method, c.path, c.body]), [
      ['POST', `${ME}/lines`, tea],
      ['PUT', `${ME}/lines/l1`, { quantity: 3 }],
      ['DELETE', `${ME}/lines/l1`, undefined],
      ['POST', `${ME}/clear`, { cartId: 'c1', version: 3 }],
    ]);
    assert.ok(t.calls.every((c) => c.headers.get('X-Expected-User') === 'u1'));
    assert.deepEqual(t.calls.map((c) => c.headers.get('Idempotency-Key')), ['key-1', null, null, null]);
  });
  it('sends the note only when there is one to change; an empty one removes it', async () => {
    const t = setup();
    for (const update of [{ quantity: 3 }, { quantity: 3, note: undefined }, { quantity: 3, note: 'ít đá' }, { quantity: 3, note: '' }]) {
      const saving = t.cart.updateLine('u1', 'l1', update);
      t.calls.at(-1)!.answer(200, { ...short({ version: 2 }), line: null });
      await saving;
    }
    assert.deepEqual(t.calls.map((c) => c.body), [{ quantity: 3 }, { quantity: 3 }, { quantity: 3, note: 'ít đá' }, { quantity: 3, note: '' }]);
  });
  it('an add repeated for the CSRF token keeps its key and its user', async () => {
    const t = setup();
    const add = t.cart.add('u1', tea, 'key-1');
    t.calls[0].answer(403, { status: 403, code: 'CSRF_INVALID' });
    await settle();
    t.calls[1].answer(204); // the new token
    await settle();
    t.calls[2].answer(200, { ...short(), line: null });
    assert.equal(await add, undefined, 'added by an earlier try and removed since');
    assert.deepEqual([t.calls[0], t.calls[2]].map((c) => [c.headers.get('Idempotency-Key'), c.headers.get('X-Expected-User')]), [['key-1', 'u1'], ['key-1', 'u1']]);
  });
  it('gives and counts nothing of whoever signed in meanwhile', async () => {
    const t = setup();
    const own = t.cart.load('u1');
    t.calls[0].answer(200, { ...emptyCart, ...short({ version: 1, itemCount: 2 }) });
    await own;
    const loading = t.cart.load('u1');
    t.calls[1].answer(200, { ...emptyCart, ...short({ version: 9, itemCount: 7 }), customerId: 'u2' });
    await assert.rejects(loading, code('SIGNED_IN_USER_CHANGED'));
    const add = t.cart.add('u1', tea, 'k');
    t.calls[2].answer(409, { status: 409, code: 'SIGNED_IN_USER_CHANGED' });
    await assert.rejects(add, code('SIGNED_IN_USER_CHANGED'));
    assert.equal(t.changed(), 2);
    assert.equal(t.cart.get()?.itemCount, 2, 'the known count stays as it was');
  });
  it('only "the shop cannot be read" says that nothing was written; a busy cart says nothing about it', async () => {
    const t = setup();
    for (const [c, unknown] of [['STORE_UNAVAILABLE', false], ['CART_BUSY', true]] as const) {
      const add = t.cart.add('u1', tea, 'k');
      t.calls.at(-1)!.answer(503, { status: 503, code: c }, { 'Retry-After': '1' });
      await assert.rejects(add, (e: AppError) => e.code === c && e.outcomeUnknown === unknown);
    }
    assert.equal(t.calls.length, 2, 'a write is not repeated by itself');
  });
});

describe('the number on the cart icon', () => {
  it('comes from the summary and from every other answer', async () => {
    const t = setup();
    let told = 0;
    t.cart.subscribe(() => told++);
    assert.equal(t.cart.get(), undefined, 'not known, never 0');
    const asked = t.cart.refreshCount();
    assert.equal(t.calls[0].path, `${ME}/summary`);
    t.calls[0].answer(200, short());
    assert.equal(await asked, true);
    assert.deepEqual(t.cart.get(), { cartId: 'c1', version: 1, itemCount: 2 });
    assert.equal(t.cart.get(), t.cart.get(), 'the same object, or React renders for ever');
    const set = t.cart.updateLine('u1', 'l1', { quantity: 5 });
    t.calls[1].answer(200, { ...short({ version: 2, itemCount: 5 }), line: null });
    await set;
    assert.equal(t.cart.get()?.itemCount, 5);
    assert.equal(told, 2);
  });
  it('a late answer about an older version changes nothing', async () => {
    const t = setup();
    const slow = t.cart.refreshCount();
    const set = t.cart.updateLine('u1', 'l1', { quantity: 5 });
    t.calls[1].answer(200, { ...short({ version: 2, itemCount: 5 }), line: null });
    await set;
    t.calls[0].answer(200, short());
    await slow;
    assert.equal(t.cart.get()?.itemCount, 5);
  });
  it('a slow first add is not lost to a summary that still found no cart: it asks once more', async () => {
    const t = setup();
    const add = t.cart.add('u1', tea, 'k');
    const asked = t.cart.refreshCount();
    t.calls[1].answer(200, none);
    await asked;
    t.calls[0].answer(200, { ...short(), line: null });
    await add;
    assert.equal(t.calls.length, 3);
    assert.equal(t.calls[2].path, `${ME}/summary`);
    t.calls[2].answer(200, short());
    await settle();
    assert.equal(t.cart.get()?.itemCount, 2);
    assert.equal(t.calls.length, 3);
  });
  it('without an answer to that question no number is shown', async () => {
    const t = setup();
    const add = t.cart.add('u1', tea, 'k');
    const asked = t.cart.refreshCount();
    t.calls[1].answer(200, none);
    await asked;
    t.calls[0].answer(200, { ...short(), line: null });
    await add;
    t.calls[2].lose();
    await settle();
    assert.equal(t.cart.get(), undefined);
  });
  it('a failed question keeps the number; two at once are one call; nobody signed in asks nothing', async () => {
    const t = setup();
    const first = t.cart.refreshCount();
    t.calls[0].answer(200, short());
    await first;
    const both = [t.cart.refreshCount(), t.cart.refreshCount()];
    assert.equal(t.calls.length, 2);
    t.calls[1].lose();
    assert.deepEqual(await Promise.all(both), [false, false]);
    assert.equal(t.cart.get()?.itemCount, 2);
    t.auth.become({ status: 'signedOut', reason: 'left' });
    assert.equal(await t.cart.refreshCount(), false);
    assert.equal(t.calls.length, 2);
  });
  it('belongs to one user: nothing after a sign-out, nothing for the next one, also when the answer comes late', async () => {
    const t = setup();
    const first = t.cart.refreshCount();
    t.calls[0].answer(200, short());
    await first;
    let told = 0;
    t.cart.subscribe(() => told++);
    const late = t.cart.load('u1');
    t.auth.become({ status: 'signedOut', reason: 'expired', heldUser: lan });
    assert.equal(t.cart.get(), undefined);
    assert.equal(told, 1, 'the header hears of the sign-out');
    t.auth.become(signedIn(minh));
    assert.equal(t.cart.get(), undefined);
    t.calls[1].answer(200, { ...emptyCart, ...short({ version: 9, itemCount: 9 }) });
    await late;
    assert.equal(t.cart.get(), undefined);
    const minhs = t.cart.refreshCount();
    t.calls[2].answer(200, { ...none, customerId: 'u2' });
    await minhs;
    assert.equal(t.cart.get()?.itemCount, 0);
  });
});

describe('the demo checkout', () => {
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

  const shown: Cart = {
    cartId: 'c1', version: 4, itemCount: 2, lineCount: 1, total: 70000, currency: 'VND', checkoutBlocked: false,
    stores: [{ merchantId: 'm1', storeId: 's1', storeName: 'Shop', flags: [], blocked: false, currency: 'VND', subtotal: 70000, lines: [{ lineId: 'l1', productId: 'p1', sku: 'TEA', productName: 'Tea', quantity: 2, price: 35000, currency: 'VND', lineTotal: 70000, priceWhenAdded: 35000, flags: [], blocked: false }] }],
  };
  const request = (cart = shown, phone = '0901234567') => ({ customerId: 'u1', cart, delivery: { recipient: 'Lan Pham', phone, address: '12 Le Loi', note: 'ring twice' }, payment: 'COD' as const });
  const ORDERS = 'oms-web:v1:orders:u1';
  function shop(clear: () => Promise<void> = async () => {}) {
    const s = session(signedIn());
    const cleared: unknown[][] = [];
    const orders = createLocalOrders(s, { clear: (...args) => (cleared.push(args), assert.equal(data.has(ORDERS), false, 'the cart goes first'), clear()) });
    return { s, orders, cleared };
  }

  it('empties the cart that is shown, then keeps one order per shop without contact data', async () => {
    const t = shop();
    assert.equal((await t.orders.checkout(request())).length, 1);
    assert.deepEqual(t.cleared, [['u1', 'c1', 4]]);
    assert.equal(t.orders.get()[0].total, 70000);
    assert.doesNotMatch([...data.values()].join(), /Lan Pham|0901234567|Le Loi|ring twice/);
    t.s.become(signedIn(minh));
    assert.deepEqual(t.orders.get(), [], 'another user never sees them');
    t.s.become({ status: 'signedOut', reason: 'expired', heldUser: lan });
    assert.equal(t.orders.get().length, 1, 'readable while the session has ended');
  });
  it('without a cleared cart there is no order; the repeat makes one set', async () => {
    let fail = true;
    const t = shop(async () => {
      if (fail) throw new AppError(0, 'no answer', [], { outcomeUnknown: true });
    });
    await assert.rejects(t.orders.checkout(request()));
    assert.equal(data.has(ORDERS), false);
    fail = false;
    await t.orders.checkout(request());
    assert.equal(t.orders.get().length, 1);
  });
  it('checks everything before it empties the cart', async () => {
    const t = shop();
    await assert.rejects(t.orders.checkout(request(shown, '12')));
    await assert.rejects(t.orders.checkout(request({ ...shown, checkoutBlocked: true })));
    await assert.rejects(t.orders.checkout(request({ ...shown, stores: [] })));
    t.s.become(signedIn(minh));
    await assert.rejects(t.orders.checkout(request()));
    t.s.become({ status: 'signedOut', reason: 'expired', heldUser: lan });
    await assert.rejects(t.orders.checkout(request()));
    assert.deepEqual(t.cleared, []);
  });
  it('the orders are for the customer who placed them, also when the session changes meanwhile', async () => {
    for (const next of [signedIn(minh), { status: 'signedOut', reason: 'left' } as const]) {
      data.clear();
      let go = () => {};
      const t = shop(() => new Promise((r) => (go = r)));
      const placing = t.orders.checkout(request());
      t.s.become(next);
      go();
      await placing;
      assert.deepEqual([...data.keys()], [ORDERS]);
      assert.deepEqual(t.orders.get(), []);
      t.s.become(signedIn());
      assert.equal(t.orders.get().length, 1);
    }
  });
  it('an order of an older build is still read', () => {
    data.set(ORDERS, JSON.stringify([{ id: 'o1', storeName: 'Shop', total: 35000, lines: [{ skuId: 'k1', productId: 'p1', sku: 'TEA', productName: 'Tea', price: 35000, currency: 'VND', quantity: 1 }] }]));
    const [o] = shop().orders.get();
    assert.deepEqual([o.total, o.currency, o.lines[0].sku], [35000, undefined, 'TEA']);
  });
  it('the old browser carts and what the mock sign-in kept go, nothing else', () => {
    for (const k of ['session', 'cart:mock-0901234567', 'orders:mock-0901234567', 'cart:u1', 'orders:u1', 'seller-workspace-2']) data.set(`oms-web:v1:${k}`, '1');
    data.set('other-app:cart:u1', '1');
    forgetOldShopperData();
    assert.deepEqual([...data.keys()].sort(), ['oms-web:v1:orders:u1', 'oms-web:v1:seller-workspace-2', 'other-app:cart:u1']);
  });
});
