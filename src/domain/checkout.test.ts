import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Cart, CartStore } from './cart';
import { addressOf, checkoutView, deliveryOf, deliveryProblems, feeOf, placeFailure, quoteIds, quotesError, quotesKey, rejectionTexts, totalWithFees, watchCheckoutMs, whatBecame, type Checkout, type DeliveryForm } from './checkout';
import { AppError } from './errors';
import { PROVINCES } from './provinces';

const store = (storeId: string, name: string): CartStore => ({
  merchantId: 'm1', storeId, storeName: name, flags: [], blocked: false, currency: 'VND', subtotal: 35000,
  lines: [{ lineId: `l-${storeId}`, productId: 'p1', sku: 'TEA', productName: 'Tea', skuName: 'Large', quantity: 1, price: 35000, currency: 'VND', lineTotal: 35000, priceWhenAdded: 35000, flags: [], blocked: false }],
});
const cart = (over: Partial<Cart> = {}): Cart => ({ cartId: 'c1', version: 5, itemCount: 2, lineCount: 2, status: 'ACTIVE', stores: [store('s1', 'Brew'), store('s2', 'Bakery')], total: 70000, currency: 'VND', checkoutBlocked: false, ...over });
const noCart = cart({ cartId: undefined, version: undefined, stores: [], itemCount: 0, status: undefined });
const checkout = (over: Partial<Checkout> = {}): Checkout => ({ cartId: 'c1', version: 5, status: 'PLACING', orders: [], reasons: [], repeated: false, ...over });
const form = (over: Partial<DeliveryForm> = {}): DeliveryForm => ({ recipientName: ' Trần Lan ', phone: '0901 234 567', line1: ' 12 Lê Lợi ', line2: '', ward: ' ', city: 'Hà Nội', postalCode: '', ...over });

describe('where the order goes (BR-ORD-15)', () => {
  it('is sent trimmed, the phone in international form, without empty optional fields', () => {
    const address = { line1: '12 Lê Lợi', line2: undefined, ward: undefined, city: 'Hà Nội', country: 'VN', postalCode: undefined };
    assert.deepEqual(deliveryOf(form()), { address, recipientName: 'Trần Lan', phone: '+84901234567' });
    assert.equal(addressOf(form({ ward: ' Bến Nghé ' }))?.ward, 'Bến Nghé');
  });
  it('the fee needs only the address', () => {
    const noName = form({ recipientName: '', phone: '' });
    assert.ok(addressOf(noName));
    assert.equal(deliveryOf(noName), undefined);
    assert.deepEqual(Object.keys(deliveryProblems(noName)).sort(), ['phone', 'recipientName']);
  });
  it('the limits are counted in characters as the services count them, without the spaces around', () => {
    for (const [field, max] of [['line1', 255], ['line2', 255], ['ward', 100], ['postalCode', 20]] as const) {
      assert.equal(deliveryProblems(form({ [field]: ` ${'🍜'.repeat(max)} ` }))[field], undefined, field);
      assert.equal(deliveryProblems(form({ [field]: '🍜'.repeat(max + 1) }))[field], `Use at most ${max} characters.`, field);
      assert.equal(addressOf(form({ [field]: '🍜'.repeat(max + 1) })), undefined, field);
    }
  });
  it('street and province are needed; a broken character is refused', () => {
    assert.deepEqual(Object.keys(deliveryProblems(form({ line1: '  ', city: '' }))).sort(), ['city', 'line1']);
    for (const bad of ['a\u0000', 'a\ud800']) assert.match(deliveryProblems(form({ line1: bad })).line1!, /cannot be sent/);
  });
  it('the list has the 34 provinces and cities, each once, in alphabetical order', () => {
    assert.equal(new Set(PROVINCES).size, 34);
    assert.equal(PROVINCES.length, 34);
    assert.deepEqual([...PROVINCES].sort((a, b) => a.localeCompare(b, 'vi')), [...PROVINCES]);
    for (const p of PROVINCES) assert.equal(p, p.normalize('NFC'));
  });
});

describe('the delivery fees', () => {
  const q1 = { storeId: 's1', quoteId: 'q1', fee: 25000, currency: 'VND' };
  const q2 = { storeId: 's2', quoteId: 'q2', fee: 30000, currency: 'VND' };
  it('belong to one address and its shops', () => {
    const a = addressOf(form())!;
    assert.notEqual(quotesKey(a, cart().stores), quotesKey({ ...a, ward: 'x' }, cart().stores));
    assert.notEqual(quotesKey(a, cart().stores), quotesKey(a, [store('s1', 'Brew')]));
    assert.equal(quotesKey(a, cart().stores), quotesKey(addressOf(form({ recipientName: 'x' }))!, cart().stores));
  });
  it('a checkout needs one for every shop; the total too', () => {
    assert.deepEqual(quoteIds(cart(), [q2, q1]), [{ storeId: 's1', quoteId: 'q1' }, { storeId: 's2', quoteId: 'q2' }]);
    assert.equal(totalWithFees(cart(), [q1, q2]), 125000);
    for (const quotes of [undefined, [], [q1], [q1, { storeId: 's2', code: 'DELIVERY_UNAVAILABLE' }]]) {
      assert.equal(quoteIds(cart(), quotes), undefined);
      assert.equal(totalWithFees(cart(), quotes), undefined);
    }
    assert.equal(quoteIds(noCart, []), undefined);
  });
  it('no total over two currencies, or when the items have none', () => {
    assert.equal(totalWithFees(cart(), [q1, { ...q2, currency: 'USD' }]), undefined);
    assert.equal(totalWithFees(cart({ total: undefined }), [q1, q2]), undefined);
  });
  it('no delivery is final; anything else without a fee is asked again', () => {
    assert.equal(feeOf({ storeId: 's1', code: 'DELIVERY_UNAVAILABLE' }).show, 'unavailable');
    assert.deepEqual([feeOf({ storeId: 's1', code: 'STORE_UNAVAILABLE' }).show, feeOf({ storeId: 's1', code: 'NEW' }).show, feeOf(undefined).show], ['retry', 'retry', 'retry']);
    assert.deepEqual(feeOf({ ...q1, fee: 0 }), { show: 'fee', fee: 0, currency: 'VND' });
  });
  it('a failure says what to do', () => {
    const text = (code?: string) => quotesError(new AppError(503, 'server text', [], { code }));
    assert.match(text('CHECKOUT_NOT_OPEN'), /not open yet/);
    assert.match(text('VALIDATION_FAILED'), /check the address/);
    assert.match(text('DELIVERY_QUOTES_BUSY'), /Try again in a moment/);
    assert.match(text(), /Try again in a moment/);
  });
});

describe('which checkout the page shows', () => {
  const placing = checkout();
  const placed = checkout({ status: 'PLACED' });
  const rejected = checkout({ status: 'REJECTED' });
  it('one that is being placed, always; also when only the cart knows it', () => {
    assert.equal(checkoutView(placing, cart()), 'waiting');
    assert.equal(checkoutView(checkout({ cartId: 'other' }), noCart), 'waiting');
    assert.equal(checkoutView(placed, cart({ status: 'CHECKING_OUT' })), 'waiting');
  });
  it('a refused one only while the cart was not changed since, or when this page waited for it', () => {
    assert.equal(checkoutView(rejected, cart({ version: 6 })), 'rejected');
    assert.equal(checkoutView(rejected, cart({ version: 7 })), 'form');
    assert.equal(checkoutView(rejected, cart({ cartId: 'c2', version: 6 })), 'form');
    assert.equal(checkoutView(rejected, cart({ version: 7 }), { followed: true }), 'rejected');
    assert.equal(checkoutView(rejected, noCart, { followed: true }), 'empty');
    assert.equal(checkoutView(rejected, cart({ version: 6 }), { triedAgain: true }), 'form', 'a later try failed in another way: that is told instead');
  });
  it('a placed one only without a new cart, or when this page waited for it', () => {
    assert.equal(checkoutView(placed, noCart), 'placed');
    assert.equal(checkoutView(placed, cart({ cartId: 'c2', version: 1 })), 'form');
    assert.equal(checkoutView(placed, cart({ cartId: 'c2', version: 1 }), { followed: true }), 'placed');
  });
  it('without one: the form, or nothing to order', () => {
    assert.deepEqual([checkoutView(undefined, cart()), checkoutView(undefined, noCart)], ['form', 'empty']);
  });
});

describe('waiting for the outcome', () => {
  const sent = { cartId: 'c1', version: 5, askedAfterMs: 10_000 };
  it('a lost request may still be running: no order is an answer only 10 s later', () => {
    assert.deepEqual([0, 9_999, 10_000].map((askedAfterMs) => whatBecame(undefined, { ...sent, askedAfterMs })), ['wait', 'wait', 'nothing']);
    assert.equal(whatBecame(checkout({ status: 'PLACED' }), { ...sent, askedAfterMs: 0 }), 'decided', 'an order that is there counts at once');
  });
  it('after a try without a clear answer only the checkout of that try counts', () => {
    assert.equal(whatBecame(checkout({ status: 'PLACED' }), sent), 'decided');
    assert.equal(whatBecame(checkout({ status: 'PLACED', cartId: 'c0' }), sent), 'nothing');
    assert.equal(whatBecame(checkout({ status: 'REJECTED', version: 4 }), sent), 'nothing');
    assert.equal(whatBecame(undefined, sent), 'nothing');
  });
  it('one that is being placed wins, whichever it is', () => {
    assert.equal(whatBecame(checkout({ cartId: 'c9' }), sent), 'wait');
    assert.equal(whatBecame(checkout(), undefined), 'wait');
  });
  it('a page that follows one shows the newest outcome', () => {
    assert.equal(whatBecame(checkout({ status: 'REJECTED', version: 9 }), undefined), 'decided');
    assert.equal(whatBecame(undefined, undefined), 'wait');
  });
  it('asks often at first, then less', () => {
    assert.deepEqual([0, 9_999, 10_000, 119_999, 120_000].map(watchCheckoutMs), [2_000, 2_000, 5_000, 5_000, 15_000]);
  });
});

describe('a try that failed', () => {
  const of = (status: number, code?: string, outcomeUnknown = false) => placeFailure(new AppError(status, 'server text', [], { code, outcomeUnknown }));
  it('an order that is being placed already is shown', () => {
    for (const code of ['CHECKOUT_CONTENT_CHANGED', 'CHECKOUT_IN_PROGRESS']) assert.deepEqual(of(409, code), { then: 'follow' });
  });
  it('what was shown is not what would be ordered: the cart is read again', () => {
    for (const code of ['CART_CHANGED', 'CHECKOUT_BLOCKED', 'PRICES_CHANGED', 'PRICE_UNKNOWN']) {
      const f = of(409, code);
      assert.ok(f.then === 'tell' && f.reloadCart && /Nothing was ordered/.test(f.text), code);
    }
  });
  it('prices that could not be read before have not "changed"', () => {
    const text = (pricesShown: boolean) => {
      const f = placeFailure(new AppError(409, 'server text', [], { code: 'PRICES_CHANGED' }), { pricesShown });
      return f.then === 'tell' && f.reloadCart && f.text;
    };
    assert.equal(text(true), 'A price changed. Nothing was ordered: check the new total, then order again.');
    assert.equal(text(false), 'Some prices could not be checked before. Nothing was ordered: check the total, then order again.');
  });
  it('a refusal that ordered nothing is told, and never as the text of the server', () => {
    for (const [status, code] of [[503, 'CHECKOUT_NOT_OPEN'], [503, 'AUTH_UNAVAILABLE'], [401, 'UNAUTHENTICATED'], [403, 'CSRF_INVALID'], [409, 'SIGNED_IN_USER_CHANGED'], [400, 'VALIDATION_FAILED'], [413, undefined], [409, 'NEW']] as const) {
      const f = of(status, code);
      assert.ok(f.then === 'tell' && !f.reloadCart && !f.text.includes('server text'), String(code));
    }
  });
  it('without a clear answer the server is asked first', () => {
    for (const [status, code] of [[0, undefined], [500, undefined], [503, 'CART_BUSY'], [503, 'SERVICE_UNAVAILABLE'], [504, 'GATEWAY_TIMEOUT'], [502, undefined]] as const) assert.deepEqual(of(status, code, true), { then: 'findOut' }, String(code));
  });
});

describe('why nothing was ordered', () => {
  const texts = (reasons: Checkout['reasons']) => rejectionTexts(checkout({ status: 'REJECTED', reasons }), cart());
  it('names the shop and the item', () => {
    assert.deepEqual(texts([{ storeId: 's1', code: 'STORE_CLOSED' }, { storeId: 's2', sku: 'TEA', code: 'INSUFFICIENT_STOCK' }]), ['Brew: This shop was closed.', 'Bakery, Tea (Large): Not enough stock for this quantity.']);
  });
  it('without them when the cart has them no more, and each text once', () => {
    assert.deepEqual(texts([{ storeId: 'gone', sku: 'X', code: 'UNKNOWN_SKU' }, { storeId: 'gone', sku: 'Y', code: 'NOT_ORDERABLE' }]), ['Not available. Please remove it.']);
  });
  it('a changed fee with the new one when it is known', () => {
    assert.match(texts([{ storeId: 's1', code: 'DELIVERY_FEE_CHANGED', deliveryFee: { amount: 30000, currency: 'VND' } }])[0], /fee is now .*30,000/);
    assert.match(texts([{ storeId: 's1', code: 'DELIVERY_FEE_CHANGED' }])[0], /fee has changed/);
  });
  it('every code of the contract has its own text; an unknown one and none get a general one', () => {
    const general = texts([])[0];
    assert.match(general, /check your details and your cart/);
    for (const code of ['STORE_CLOSED', 'STORE_INACTIVE', 'MERCHANT_SUSPENDED', 'DAILY_CAP_REACHED', 'INSUFFICIENT_STOCK', 'PRODUCT_INACTIVE', 'UNKNOWN_SKU', 'NOT_ORDERABLE', 'CURRENCY_MISMATCH', 'DELIVERY_UNAVAILABLE', 'DELIVERY_FEE_CHANGED', 'STORE_UNAVAILABLE', 'RESERVE_TIMEOUT', 'RESERVE_FAILED', 'STALE', 'EXPIRED'])
      assert.notEqual(texts([{ code }])[0], general, code);
    for (const code of ['INVALID_REQUEST', 'NEW', 'toString']) assert.equal(texts([{ code }])[0], general, code);
  });
});
