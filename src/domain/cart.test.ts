import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addedText,
  addError,
  afterAnswer,
  afterFailedAdd,
  changeError,
  clampQuantity,
  countKey,
  hasReached,
  hasUnknownFacts,
  isBeingOrdered,
  isNoteTooLong,
  lineIssues,
  MAX_LINE_QUANTITY,
  needsReload,
  newerCount,
  nextAdd,
  noteInField,
  noteLength,
  openChanges,
  openPart,
  placeError,
  sendable,
  storeIssues,
  type Cart,
  type CartCount,
  type CartItem,
  type CartLine,
  type CartStore,
  type OpenAdd,
} from './cart';
import { AppError } from './errors';
import { splitIntoOrders } from './order';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  lineId: 'l1', productId: 'p1', sku: 'TEA', productName: 'Tea', quantity: 1, price: 35000, currency: 'VND', lineTotal: 35000, priceWhenAdded: 35000, flags: [], blocked: false, ...over,
});
const store = (over: Partial<CartStore> = {}): CartStore => ({ merchantId: 'm1', storeId: 's1', storeName: 'Shop', flags: [], blocked: false, currency: 'VND', subtotal: 35000, lines: [line()], ...over });
const cart = (over: Partial<Cart> = {}): Cart => ({ cartId: 'c1', version: 1, itemCount: 1, lineCount: 1, stores: [store()], total: 35000, currency: 'VND', checkoutBlocked: false, ...over });
const texts = (over: Partial<CartLine>) => lineIssues(line(over)).map((i) => i.text);

describe('what the flags of the cart say (BR-CRT-03)', () => {
  it('each blocking flag of a line has its text', () => {
    const expected: Record<string, string> = {
      UNKNOWN_SKU: 'Not available',
      NOT_ORDERABLE: 'Not available',
      PRODUCT_INACTIVE: 'No longer available',
      CURRENCY_MISMATCH: "Its price is not in the shop's currency",
      INSUFFICIENT_STOCK: 'Not enough stock for this quantity',
    };
    for (const [flag, text] of Object.entries(expected)) assert.deepEqual(lineIssues(line({ flags: [flag], blocked: true })), [{ text, blocking: true }], flag);
  });
  it('each blocking flag of a shop has its text, the same one once', () => {
    const of = (...flags: string[]) => storeIssues(store({ flags, blocked: true })).map((i) => i.text);
    assert.deepEqual(of('STORE_CLOSED'), ['This shop is closed right now']);
    assert.deepEqual(of('STORE_INACTIVE', 'MERCHANT_SUSPENDED'), ['This shop is not taking orders']);
  });
  it('tells how many are left only from 0 to 5 (BR-CAT-04)', () => {
    const left = (availableQuantity?: number) => texts({ flags: ['INSUFFICIENT_STOCK'], blocked: true, availableQuantity });
    assert.deepEqual(left(0), ['Sold out']);
    assert.deepEqual(left(5), ['Only 5 left']);
    assert.deepEqual(left(6), ['Not enough stock for this quantity']);
    assert.deepEqual(left(), ['Not enough stock for this quantity']);
  });
  it('a changed price informs, also next to a blocking flag', () => {
    const [i] = lineIssues(line({ price: 39000, flags: ['PRICE_CHANGED'] }));
    assert.equal(i.blocking, false);
    assert.match(i.text, /35,000/);
    const mixed = lineIssues(line({ currency: 'USD', flags: ['CURRENCY_MISMATCH', 'PRICE_CHANGED'], blocked: true }));
    assert.equal(mixed.at(-1)?.text, 'Price changed', 'no amount in a currency it may not have had');
    assert.equal(lineIssues(line({ flags: ['INSUFFICIENT_STOCK', 'PRICE_CHANGED'], blocked: true })).length, 2);
  });
  it('what the server blocks for a reason this build does not know still says so; without `blocked` it says nothing', () => {
    for (const flag of ['NEW_FLAG', 'toString']) {
      assert.deepEqual(texts({ flags: [flag], blocked: true }), ['Cannot be ordered right now']);
      assert.deepEqual(texts({ flags: [flag] }), []);
      assert.deepEqual(storeIssues(store({ flags: [flag], blocked: true })).map((i) => i.text), ['Cannot be ordered right now']);
      assert.deepEqual(storeIssues(store({ flags: [flag] })), []);
    }
  });
  it('an item with a broken price asks to be removed, and is no unknown fact that a new try could settle', () => {
    const broken = line({ flags: ['PRICE_INVALID'], blocked: true });
    assert.deepEqual(lineIssues(broken), [{ text: 'Cannot be ordered, please remove it', blocking: true }]);
    assert.equal(hasUnknownFacts(cart({ stores: [store({ lines: [broken] })] })), false);
    assert.deepEqual(texts({ flags: ['CURRENCY_MISMATCH', 'PRICE_INVALID'], blocked: true }), [
      "Its price is not in the shop's currency",
      'Cannot be ordered, please remove it',
    ]);
  });
  it('unknown facts are told once for the page and block nothing', () => {
    assert.equal(hasUnknownFacts(cart()), false);
    assert.equal(hasUnknownFacts(cart({ stores: [store({ flags: ['STORE_UNKNOWN'] })] })), true);
    for (const flag of ['PRICE_UNKNOWN', 'STOCK_UNKNOWN']) {
      assert.equal(hasUnknownFacts(cart({ stores: [store(), store({ lines: [line(), line({ flags: [flag] })] })] })), true);
      assert.deepEqual(texts({ flags: [flag] }), []);
    }
  });
});

describe('the quantity to choose', () => {
  it('is 1 to 99, capped by the stock only when that is low', () => {
    assert.equal(clampQuantity(0), 1);
    assert.equal(clampQuantity(1000), MAX_LINE_QUANTITY);
    assert.equal(clampQuantity(5, 2), 2);
    assert.equal(clampQuantity(5, 0), 0);
    assert.equal(clampQuantity(50, 37), 50, 'a cap at 37 would tell the stock');
  });
});

describe('which count is newer', () => {
  const of = (cartId: string | undefined, version: number | undefined, sentAt: number, answeredAt: number) => ({ count: { cartId, version, itemCount: 1 }, sentAt, answeredAt });
  it('the first one', () => assert.equal(newerCount(undefined, of('c1', 1, 1, 2)), 'next'));
  it('the higher version of the same cart, whatever arrives first', () => {
    assert.equal(newerCount(of('c1', 5, 1, 4), of('c1', 4, 2, 5)), 'last');
    assert.equal(newerCount(of('c1', 4, 2, 3), of('c1', 5, 1, 4)), 'next');
  });
  it('another cart, or none, when its call was sent after the other answer', () => {
    assert.equal(newerCount(of('c1', 9, 1, 2), of(undefined, undefined, 3, 4)), 'next');
    assert.equal(newerCount(of('c1', 9, 1, 2), of('c2', 1, 3, 4)), 'next');
  });
  it('nobody can tell when the calls overlapped: a slow first add and a summary without a cart, in both orders', () => {
    assert.equal(newerCount(of(undefined, undefined, 2, 3), of('c1', 1, 1, 4)), 'unclear');
    assert.equal(newerCount(of('c1', 1, 1, 3), of(undefined, undefined, 2, 4)), 'unclear');
  });
});

describe('when the cart page loads again', () => {
  const at = (version: number | undefined, cartId: string | undefined = 'c1'): CartCount => ({ cartId, version, itemCount: 1 });
  const none: CartCount = { itemCount: 0 };
  it('for a newer version, another cart, or none', () => {
    assert.equal(needsReload(at(4), at(5), false, undefined), true);
    assert.equal(needsReload(at(4), at(1, 'c2'), false, undefined), true);
    assert.equal(needsReload(at(4), none, false, undefined), true);
    assert.equal(needsReload(none, at(1), false, undefined), true);
  });
  it('not for the same or an older one, before the first cart, while it loads, or when nothing is known', () => {
    assert.equal(needsReload(at(5), at(5), false, undefined), false);
    assert.equal(needsReload(at(5), at(4), false, undefined), false);
    assert.equal(needsReload(none, none, false, undefined), false);
    assert.equal(needsReload(undefined, at(5), false, undefined), false);
    assert.equal(needsReload(at(4), at(5), true, undefined), false);
    assert.equal(needsReload(at(4), undefined, false, undefined), false);
  });
  it('once for one state: while the service is down it does not go on and on', () => {
    assert.equal(needsReload(at(4), at(5), false, countKey(at(5))), false);
    assert.equal(needsReload(at(4), at(6), false, countKey(at(5))), true);
    assert.equal(needsReload(at(4), none, false, countKey(none)), false);
  });
  it("the shopper's own number stays until the cart shown has the change", () => {
    assert.equal(hasReached(at(4), at(5)), false);
    assert.equal(hasReached(at(5), at(5)), true);
    assert.equal(hasReached(at(1, 'c2'), at(5)), true);
  });
});

describe('the note of an item (BR-CRT-09)', () => {
  it('is at most 100 characters as the server counts them, without the spaces around it', () => {
    assert.equal(noteLength('  đá 🧊 '), 4, 'an emoji is one');
    assert.equal(isNoteTooLong('🧊'.repeat(100)), false);
    assert.equal(isNoteTooLong(` ${'a'.repeat(100)} `), false);
    assert.equal(isNoteTooLong('a'.repeat(101)), true);
  });
  it('goes out trimmed; an empty one removes the old one', () => {
    assert.deepEqual(sendable({ note: ' less ice ' }), { quantity: undefined, note: 'less ice' });
    assert.deepEqual(sendable({ note: '  ', quantity: 5 }), { quantity: 5, note: '' });
    assert.deepEqual(sendable({ quantity: 5 }), { quantity: 5, note: undefined }, 'the server keeps the note');
    assert.equal(sendable({}), undefined);
  });
  const long = 'a'.repeat(101);
  const before = { cartId: 'c1', version: 1, itemCount: 2 };
  const state = { cartId: 'c1', version: 2, itemCount: 3 };
  it('stays behind while it is too long; the quantity does not wait for it, and is the cart\'s again once it is saved', () => {
    assert.equal(sendable({ note: long }), undefined);
    assert.deepEqual(sendable({ note: long, quantity: 3 }), { quantity: 3, note: undefined });
    const change = afterAnswer({ note: long, quantity: 3 }, { quantity: 3 }, state);
    assert.equal(openPart(change, before)?.quantity, 3, 'the cart shown is older');
    assert.deepEqual([openPart(change, state)?.quantity, openPart(change, state)?.note], [undefined, long]);
  });
  it('an answer settles only what was sent', () => {
    const sent = { quantity: 2, note: 'less' };
    const isOpen = (edit: { quantity?: number; note?: string }) => openPart(afterAnswer(edit, sent, state), state) !== undefined;
    assert.equal(isOpen({ note: 'less ' }), false);
    assert.equal(isOpen({ note: 'less', quantity: 2 }), false);
    assert.equal(isOpen({ note: 'less ice' }), true, 'typed on meanwhile');
    assert.equal(isOpen({ note: 'less', quantity: 3 }), true);
    assert.equal(isOpen({ note: '' }), true);
    assert.equal(openPart(afterAnswer({ quantity: 2 }, { quantity: 2 }, state), before)?.quantity, 2, 'the cart shown is older');
    assert.equal(afterAnswer({ removing: true }, sent, state).saved, undefined, 'the removal tells its own outcome');
  });
  it('holds up the checkout only on a line that is there: nobody could shorten the note of one that was removed elsewhere', () => {
    const edits = { l1: { note: long } };
    assert.equal(openChanges(edits, cart()).length, 1);
    assert.equal(openChanges(edits, cart({ stores: [store({ lines: [line({ lineId: 'l2' })] })] })).length, 0);
    assert.equal(openChanges(edits, cart({ stores: [] })).length, 0);
    assert.equal(openChanges({ l1: { quantity: 2, saved: before } }, cart()).length, 0);
    assert.equal(openChanges({}, undefined).length, 0);
  });
  it('the field keeps what is typed, also once it is saved, until the cart has another note', () => {
    assert.equal(noteInField(undefined, false, undefined), '');
    assert.equal(noteInField(undefined, false, 'old'), 'old');
    assert.equal(noteInField('less ', true, 'old'), 'less ', 'not saved yet');
    assert.equal(noteInField('less ', false, 'less'), 'less ', 'the space before the next word stays');
    assert.equal(noteInField('less', false, 'from another device'), 'from another device');
    assert.equal(noteInField('', true, 'old'), '');
  });
  it('a cart that is being ordered cannot change', () => {
    assert.deepEqual([undefined, 'ACTIVE', 'CHECKING_OUT'].map((status) => isBeingOrdered(cart({ status }))), [false, false, true]);
  });
});

describe('one press of "Add" counts once', () => {
  const tea: CartItem = { merchantId: 'm1', storeId: 's1', productId: 'p1', sku: 'TEA', quantity: 2 };
  let n = 0;
  const newKey = () => `k${++n}`;
  const lost = new AppError(0, 'no answer', [], { outcomeUnknown: true });
  const refused = (status: number, code?: string) => new AppError(status, 'text', [], { code });
  const open = (e: AppError = lost) => afterFailedAdd(nextAdd(undefined, 'u1', tea, newKey), e);

  it('the same thing again after no answer keeps the key', () => {
    const first = open()!;
    assert.equal(nextAdd(first, 'u1', { ...tea }, newKey).key, first.key);
  });
  it('anything else is a new add', () => {
    const first = open()!;
    for (const item of [{ ...tea, quantity: 3 }, { ...tea, sku: 'TEA-L' }, { ...tea, productId: 'p2' }, { ...tea, storeId: 's2' }, { ...tea, merchantId: 'm2' }])
      assert.notEqual(nextAdd(first, 'u1', item, newKey).key, first.key, JSON.stringify(item));
    assert.notEqual(nextAdd(first, 'u2', tea, newKey).key, first.key);
    assert.notEqual(nextAdd(undefined, 'u1', tea, newKey).key, first.key);
  });
  it('an answer about the add itself settles it', () => {
    for (const [status, code] of [[404, 'ITEM_NOT_FOUND'], [409, 'CHECKOUT_IN_PROGRESS'], [409, 'CART_FULL'], [409, 'CART_STORES_FULL'], [409, 'IDEMPOTENCY_KEY_REUSED'], [400, 'VALIDATION_FAILED']] as const)
      assert.equal(open(refused(status, code)), undefined, code);
  });
  it('every other answer comes before the key is looked at and keeps it', () => {
    for (const e of [refused(409, 'SIGNED_IN_USER_CHANGED'), refused(401, 'UNAUTHENTICATED'), refused(403), refused(404), refused(413), refused(415), refused(429, 'RATE_LIMITED'), refused(503, 'AUTH_UNAVAILABLE'), refused(503, 'STORE_UNAVAILABLE'), refused(503, 'SERVICE_UNAVAILABLE'), refused(504)]) {
      const o = open(e);
      assert.ok(o, `${e.status} ${e.code}`);
      assert.equal(o.unknown, false);
    }
  });
  it('a refusal after an unanswered try does not say that nothing was added', () => {
    const again = (e: AppError) => afterFailedAdd(open()!, e) as OpenAdd;
    for (const e of [refused(409, 'SIGNED_IN_USER_CHANGED'), refused(503, 'STORE_UNAVAILABLE'), refused(401, 'UNAUTHENTICATED')]) {
      assert.equal(again(e).unknown, true);
      assert.match(addError(e, again(e)), /not known.*counts once/);
    }
  });
  it('says what became of it', () => {
    assert.match(addError(lost, open()), /not known.*counts once/);
    assert.match(addError(refused(503, 'STORE_UNAVAILABLE'), open(refused(503, 'STORE_UNAVAILABLE'))), /Nothing was added/);
    assert.match(addError(refused(409, 'CHECKOUT_IN_PROGRESS'), undefined), /still being placed.*Nothing was added/);
    assert.match(addError(refused(409, 'CART_FULL'), undefined), /100 different items/);
    assert.match(addError(refused(409, 'CART_STORES_FULL'), undefined), /10 shops/);
    assert.equal(addedText({ quantity: 2, atMaximum: false }), 'Added to your cart');
    assert.match(addedText({ quantity: 99, atMaximum: true }), /99 of this item/);
    assert.match(addedText(undefined), /removed since/);
  });
  it('a failed change and a failed order say what became of them', () => {
    assert.match(changeError(refused(404, 'LINE_NOT_FOUND')), /no longer in your cart/);
    assert.match(changeError(lost), /not known/);
    assert.match(changeError(refused(409, 'CHECKOUT_IN_PROGRESS')), /being placed.*Nothing was changed/);
    assert.match(placeError(refused(409, 'CART_CHANGED')), /Nothing was ordered/);
    assert.match(placeError(lost), /not known.*safe/);
    const busy = refused(503, 'AUTH_UNAVAILABLE');
    assert.doesNotMatch(placeError(busy), /not known/);
    assert.match(placeError(busy, true), /not known.*safe/, 'the try before may have emptied the cart');
    assert.match(placeError(refused(409, 'CART_CHANGED'), true), /Nothing was ordered/);
  });
});

describe('demo orders of a cart (BR-ORD-01)', () => {
  const delivery = { recipient: 'Lan Pham', phone: '0900000000', address: '12 Le Loi', note: 'ring twice' };
  const ids = () => {
    let n = 0;
    return { checkoutId: 'co1', newId: () => `o${++n}`, now: '2026-10-27T00:00:00Z' };
  };
  it("one per shop with the server's subtotal, sharing the checkout id", () => {
    const two = cart({ stores: [store(), store({ storeId: 's2', storeName: 'Shop 2', subtotal: 20000 })] });
    const orders = splitIntoOrders({ customerId: 'u1', cart: two, delivery, payment: 'COD' }, ids());
    assert.deepEqual(orders.map((o) => [o.storeId, o.total, o.currency, o.checkoutId, o.customerId]), [['s1', 35000, 'VND', 'co1', 'u1'], ['s2', 20000, 'VND', 'co1', 'u1']]);
    assert.equal(orders[0].lines[0].productName, 'Tea');
  });
  it("keeps nobody's contact data", () => {
    assert.doesNotMatch(JSON.stringify(splitIntoOrders({ customerId: 'u1', cart: cart(), delivery, payment: 'COD' }, ids())), /Lan Pham|0900000000|Le Loi|ring twice/);
  });
});
