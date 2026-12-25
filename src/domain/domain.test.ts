import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addLine, clampQuantity, groupByShop, MAX_LINE_QUANTITY, setLineQuantity, subtotal, type CartLine } from './cart';
import { matchesQuery } from './catalog';
import { availableFor, cannotBuy, checkedTrend, isStockOut, movementEffect, stockBySku, stockTrend, stockVersion, type Inventory, type StockMovement } from './inventory';
import { isValidMerchantCode, normaliseMerchantCode } from './merchant';
import { formatFromPrice, formatMoney, formatPriceRange } from './money';
import { splitIntoOrders } from './order';
import { isOpenNow, normaliseHours, type Store } from './store';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  merchantId: 'm1',
  storeId: 's1',
  storeName: 'Shop 1',
  productId: 'p1',
  productName: 'Tea',
  skuId: 'k1',
  sku: 'TEA-M',
  price: 35000,
  currency: 'VND',
  quantity: 1,
  ...over,
});

describe('money (VND, Q9/Q33)', () => {
  it('formats whole đồng', () => {
    assert.equal(formatMoney(35000), '₫35,000');
    assert.equal(formatMoney(null), '—');
  });
  it('formats the price on a card', () => {
    assert.equal(formatFromPrice(35000, 35000), '₫35,000');
    assert.equal(formatFromPrice(35000, 50000), 'From ₫35,000');
    assert.equal(formatFromPrice(null, 50000), '₫50,000');
    assert.equal(formatFromPrice(null, null), '—');
  });
  it('formats a range, collapsing equal bounds', () => {
    assert.equal(formatPriceRange(35000, 35000), '₫35,000');
    assert.equal(formatPriceRange(35000, 42000), '₫35,000 – ₫42,000');
  });
});

describe('merchant code (BR-MER-04)', () => {
  it('accepts 1–50 ASCII letters/digits, trimmed', () => {
    assert.ok(isValidMerchantCode(' Tea2Go '));
    assert.ok(isValidMerchantCode('A'.repeat(50)));
  });
  it('rejects symbols, spaces, accents and >50', () => {
    for (const bad of ['M-001', 'M 001', 'TRÀ', '', 'A'.repeat(51)]) assert.equal(isValidMerchantCode(bad), false, bad);
  });
  it('normalises to upper case', () => assert.equal(normaliseMerchantCode(' m001 '), 'M001'));
});

describe('cart (Q3: one order per store)', () => {
  it('groups lines by shop with subtotals', () => {
    const g = groupByShop([line(), line({ skuId: 'k2', quantity: 2 }), line({ storeId: 's2', storeName: 'Shop 2', skuId: 'k3' })]);
    assert.equal(g.length, 2);
    assert.equal(g[0].subtotal, 35000 * 3);
    assert.equal(g[0].itemCount, 3);
    assert.equal(g[1].storeName, 'Shop 2');
  });
  it('merges the same SKU and caps at available stock', () => {
    let lines = addLine([], line({ quantity: 2 }), 3);
    lines = addLine(lines, line({ quantity: 5 }), 3);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].quantity, 3);
  });
  it('does not add a sold-out SKU', () => assert.deepEqual(addLine([], line(), 0), []));
  it('clamps quantity to 1..MAX', () => {
    assert.equal(clampQuantity(0), 1);
    assert.equal(clampQuantity(1000), MAX_LINE_QUANTITY);
    assert.equal(clampQuantity(5, 2), 2);
  });
  it('removes a line when quantity drops to 0', () => assert.deepEqual(setLineQuantity([line()], 'k1', 0), []));
  it('computes subtotal', () => assert.equal(subtotal([line({ quantity: 2 }), line({ skuId: 'k2', price: 10000 })]), 80000));
});

describe('checkout split (Q3)', () => {
  it('creates one order per store, sharing the checkout id', () => {
    let n = 0;
    const orders = splitIntoOrders(
      { customerId: 'c1', lines: [line(), line({ storeId: 's2', storeName: 'Shop 2', skuId: 'k9', price: 20000 })], delivery: { recipient: 'A', phone: '0900000000', address: 'X' }, payment: 'COD' },
      { checkoutId: 'co1', newId: () => `o${++n}`, now: '2026-10-27T00:00:00Z' },
    );
    assert.equal(orders.length, 2);
    assert.deepEqual(orders.map((o) => o.total), [35000, 20000]);
    assert.ok(orders.every((o) => o.checkoutId === 'co1' && o.customerId === 'c1'));
  });
  it('keeps nobody\'s contact data in a demo order', () => {
    const [order] = splitIntoOrders(
      { customerId: 'c1', lines: [line()], delivery: { recipient: 'Lan Pham', phone: '0900000000', address: '12 Le Loi', note: 'ring twice' }, payment: 'COD' },
      { checkoutId: 'co1', newId: () => 'o1', now: '2026-10-27T00:00:00Z' },
    );
    assert.doesNotMatch(JSON.stringify(order), /Lan Pham|0900000000|Le Loi|ring twice/);
  });
});

describe('store open-now hint', () => {
  const store = (closed = false): Pick<Store, 'status' | 'config' | 'businessHours'> => ({
    status: 'ACTIVE',
    config: { timeZone: 'Asia/Ho_Chi_Minh', autoAcceptOrder: false, allowPreOrder: false, currency: 'VND', preparationTimeMinutes: 10 },
    businessHours: normaliseHours([]).map((h) => ({ ...h, openingTime: '08:00', closingTime: '22:00', closed })),
  });
  // 2026-10-27T03:00Z = 10:00 in Ho Chi Minh City (UTC+7)
  const at10 = new Date('2026-10-27T03:00:00Z');
  const at23 = new Date('2026-10-27T16:00:00Z');
  it('is open inside hours in the store time zone', () => assert.equal(isOpenNow(store(), at10), true));
  it('is closed outside hours', () => assert.equal(isOpenNow(store(), at23), false));
  it('is closed on a closed day or when the store is not ACTIVE', () => {
    assert.equal(isOpenNow(store(true), at10), false);
    assert.equal(isOpenNow({ ...store(), status: 'CLOSED' }, at10), false);
  });
});

describe('search', () => {
  it('matches without accents and case', () => {
    assert.ok(matchesQuery({ name: 'Trà sữa trân châu', description: null }, 'tra sua'));
    assert.ok(matchesQuery({ name: 'Đậu hũ', description: null }, 'dau'));
    assert.equal(matchesQuery({ name: 'Coffee', description: 'iced' }, 'tea'), false);
  });
});

describe('inventory', () => {
  it('classifies stock-out movements like inventory-service', () => {
    assert.ok(isStockOut('DAMAGE'));
    assert.equal(isStockOut('RECEIVE'), false);
  });
  it('treats order holds as neither stock in nor stock out (BR-INV-05)', () => {
    assert.equal(isStockOut('RESERVE'), false);
    assert.equal(movementEffect('RESERVE'), 'hold');
    assert.equal(movementEffect('RESERVE_RELEASE'), 'hold_release');
    assert.equal(movementEffect('RESERVE_EXPIRE'), 'hold_release');
    assert.equal(movementEffect('SALE'), 'out');
    assert.equal(movementEffect('RETURN'), 'in');
    assert.equal(movementEffect('SOMETHING_NEW'), 'unknown');
  });
  const inv = (over: Partial<Inventory>): Inventory => ({
    id: 'i', productId: 'p', sku: 'A', merchantId: 'm', storeId: 's', quantity: 5, reservedQuantity: 1, availableQuantity: 4, status: 'ACTIVE', updatedAt: '', ...over,
  });
  const moves = (...list: [StockMovement['type'], number][]): StockMovement[] => list.map(([type, quantity], i) => ({ id: 100 - i, inventoryId: 'i', type, quantity, createdAt: '' }));
  const onHand = (points?: { onHand: number }[]) => points?.map((p) => p.onHand);
  it('counts the stock after each change back from the current number, oldest first; holds do not change it (BR-INV-05)', () => {
    const list = moves(['DAMAGE', 2], ['RESERVE', 5], ['RECEIVE', 10], ['RESERVE_EXPIRE', 5], ['SALE', 3]);
    const points = stockTrend(list, 45)!;
    assert.deepEqual(onHand(points), [40, 37, 47, 45]);
    assert.deepEqual(points.map((p) => p.movement?.type), [undefined, 'SALE', 'RECEIVE', 'DAMAGE']);
  });
  it('shows the last `max` changes only', () => {
    assert.deepEqual(onHand(stockTrend(moves(['RECEIVE', 1], ['RECEIVE', 1], ['RECEIVE', 1]), 9, 2)), [7, 8, 9]);
    assert.deepEqual(onHand(stockTrend(moves(['RECEIVE', 1], ['SOMETHING_NEW', 1]), 9, 1)), [8, 9]);
  });
  it('shows no trend when there is nothing to show or it does not add up', () => {
    assert.equal(stockTrend([], 5), undefined);
    assert.equal(stockTrend(moves(['RESERVE', 1]), 5), undefined);
    assert.equal(stockTrend(moves(['SALE', 1], ['SOMETHING_NEW', 1]), 5), undefined);
    assert.equal(stockTrend(moves(['RECEIVE', 6]), 5), undefined);
    assert.deepEqual(onHand(stockTrend(moves(['RECEIVE', 5]), 5)), [0, 5]);
  });
  it('shows the trend only when the stock read after the history is the one shown', () => {
    const shown = inv({ quantity: 5, updatedAt: 'v2' });
    const list = moves(['RECEIVE', 2]);
    const of = stockVersion(shown);
    assert.deepEqual(onHand(checkedTrend(shown, list, { of, stock: [inv({ id: 'other', sku: 'B', quantity: 9 }), shown] })), [3, 5]);
    assert.equal(checkedTrend(shown, list, undefined), undefined);
    // Asked for older numbers: it may have been answered before the history was read.
    assert.equal(checkedTrend(shown, list, { of: stockVersion(inv({ updatedAt: 'v1' })), stock: [shown] }), undefined);
    // Written meanwhile, also when the number is the same again (+5, then −5) or only a hold changed.
    assert.equal(checkedTrend(shown, list, { of, stock: [inv({ quantity: 5, updatedAt: 'v3' })] }), undefined);
    assert.equal(checkedTrend(shown, list, { of, stock: [inv({ quantity: 6, updatedAt: 'v2' })] }), undefined);
    assert.equal(checkedTrend(shown, list, { of, stock: [] }), undefined);
  });
  it('marks an INACTIVE inventory as not orderable (BR-INV-08)', () => {
    assert.deepEqual(stockBySku([inv({}), inv({ sku: 'B', status: 'INACTIVE' })]), { A: 4, B: null });
  });
  it('tells a SKU without a record (not orderable) from stock that could not be read (unknown)', () => {
    const stock = stockBySku([inv({})]);
    assert.equal(availableFor(stock, 'A'), 4);
    assert.equal(availableFor(stock, 'MISSING'), null);
    assert.equal(availableFor(undefined, 'A'), undefined);
  });
  it('does not read inherited keys as stock (merchant SKU codes are free text)', () => {
    assert.equal(availableFor(stockBySku([inv({})]), 'constructor'), null);
    assert.equal(availableFor(stockBySku([inv({})]), 'toString'), null);
  });
});

describe('stock level shown to shoppers (decision 2026-10-27)', async () => {
  const { stockLevel, stockLabel } = await import('./inventory');
  it('hides exact counts above the low-stock threshold', () => {
    assert.equal(stockLabel(stockLevel(40)), 'In stock');
    assert.equal(stockLabel(stockLevel(3)), 'Only 3 left');
    assert.equal(stockLabel(stockLevel(0)), 'Sold out');
    assert.equal(stockLabel(stockLevel(undefined)), null);
  });
  it('shows a SKU that cannot be ordered as not available and blocks it (BR-CAT-04)', () => {
    assert.equal(stockLabel(stockLevel(null)), 'Not available');
    assert.ok(cannotBuy(stockLevel(null)));
    assert.ok(cannotBuy(stockLevel(0)));
    assert.equal(cannotBuy(stockLevel(undefined)), false);
    assert.equal(cannotBuy(stockLevel(3)), false);
  });
});

describe('cart line checks (BR-CRT-03: flag, do not remove)', async () => {
  const { checkLine, isBlocking } = await import('./cart');
  it('flags not enough stock as blocking', () => {
    const issues = checkLine(line({ quantity: 3 }), { available: 2, onSale: true, storeTakesOrders: true });
    assert.equal(issues[0].kind, 'not_enough_stock');
    assert.ok(isBlocking(issues[0]));
  });
  it('treats unknown stock as fine', () => assert.deepEqual(checkLine(line(), { onSale: true, storeTakesOrders: true }), []));
  it('blocks a SKU that cannot be ordered (BR-CAT-04)', () => {
    const [i] = checkLine(line(), { available: null, onSale: true, storeTakesOrders: true });
    assert.equal(i.kind, 'unavailable');
    assert.equal(i.message, 'Not available');
    assert.ok(isBlocking(i));
  });
  it('flags a closed store and an unavailable product', () => {
    const kinds = checkLine(line(), { onSale: false, storeTakesOrders: false }).map((i) => i.kind);
    assert.deepEqual(kinds, ['store_closed', 'unavailable']);
  });
  it('reports a price change without blocking', () => {
    const [i] = checkLine(line(), { onSale: true, storeTakesOrders: true, price: 39000 });
    assert.equal(i.kind, 'price_changed');
    assert.equal(isBlocking(i), false);
  });
});

describe('store hours boundary matches the backend', () => {
  it('is open at the closing minute (BusinessHour.isOpen is inclusive)', () => {
    const s: Pick<Store, 'status' | 'config' | 'businessHours'> = {
      status: 'ACTIVE',
      config: { timeZone: 'Asia/Ho_Chi_Minh', autoAcceptOrder: false, allowPreOrder: false, currency: 'VND', preparationTimeMinutes: 10 },
      businessHours: normaliseHours([]).map((h) => ({ ...h, openingTime: '08:00', closingTime: '22:00' })),
    };
    assert.equal(isOpenNow(s, new Date('2026-10-27T15:00:00Z')), true); // 22:00 local
    assert.equal(isOpenNow(s, new Date('2026-10-27T15:01:00Z')), false); // 22:01 local
  });
});

describe('untrusted image URLs', async () => {
  const { safeImageUrl } = await import('./catalog');
  it('allows only http(s)', () => {
    assert.equal(safeImageUrl('https://x/y.png'), 'https://x/y.png');
    assert.equal(safeImageUrl('javascript:alert(1)'), null);
    assert.equal(safeImageUrl('data:image/png;base64,AAA'), null);
  });
});

describe('no exact stock above the low-stock threshold anywhere (decision 2026-10-27)', async () => {
  const { checkLine, clampQuantity } = await import('./cart');
  it('cart message hides counts above LOW_STOCK', () => {
    const [i] = checkLine(line({ quantity: 50 }), { available: 37, onSale: true, storeTakesOrders: true });
    assert.equal(i.kind, 'not_enough_stock');
    assert.ok(!i.message.includes('37'), i.message);
  });
  it('quantity is not capped at a high stock count (that would reveal it)', () => {
    assert.equal(clampQuantity(50, 37), 50);
    assert.equal(clampQuantity(9, 3), 3);
  });
});

describe('business hours the backend can evaluate', async () => {
  const { hoursProblems, defaultBusinessHours } = await import('./store');
  it('accepts defaults, rejects missing or overnight times', () => {
    assert.deepEqual(hoursProblems(defaultBusinessHours()), []);
    const h = defaultBusinessHours();
    h[0] = { ...h[0], closingTime: '' };
    h[1] = { ...h[1], openingTime: '22:00', closingTime: '02:00' };
    assert.equal(hoursProblems(h).length, 2);
  });
});

describe('ids', async () => {
  const { isUuid, newId } = await import('./ids');
  it('generates UUID-shaped ids and validates them', () => {
    assert.ok(isUuid(newId()));
    assert.equal(isUuid('not-a-uuid'), false);
  });
});
