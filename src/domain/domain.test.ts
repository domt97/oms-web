import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchesQuery } from './catalog';
import { availableFor, cannotBuy, checkedTrend, isStockOut, movementEffect, stockBySku, stockTrend, stockVersion, type Inventory, type StockMovement } from './inventory';
import { isValidMerchantCode, normaliseMerchantCode } from './merchant';
import { formatFromPrice, formatMoney, formatPriceRange } from './money';
import { isOpenNow, normaliseHours, storeCodeCapitals, storeCodeProblem, storeCurrency, type Store, type StoreConfig } from './store';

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

describe('store code (BR-STO-01)', () => {
  it('small letters become capitals; other letters stay as typed', () => {
    assert.equal(storeCodeCapitals('q1_nguyenHue'), 'Q1_NGUYENHUE');
    assert.equal(storeCodeCapitals('ıßé'), 'ıßé');
  });
  it('accepts 1–20 of A–Z, 0–9 and "_", trimmed', () => {
    for (const code of ['Q', '9', '_', ' q1_hue ', 'A'.repeat(20)]) assert.equal(storeCodeProblem(code), undefined, code);
  });
  it('refuses everything else', () => {
    assert.match(storeCodeProblem('  ') ?? '', /needs a code/);
    assert.match(storeCodeProblem('A'.repeat(21)) ?? '', /at most 20/);
    for (const code of ['Q1-HUE', 'Q1 HUE', 'Q1.HUE', 'HUẾ', 'ı', 'ß', 'Q1\n2', '１']) assert.match(storeCodeProblem(code) ?? '', /only the letters/, code);
  });
});

describe('store currency (BR-STO-09)', () => {
  const config = (currency: unknown) => ({ config: { currency } as StoreConfig });
  it('in capitals; none when the settings are missing or unusable', () => {
    assert.equal(storeCurrency(config('VND')), 'VND');
    assert.equal(storeCurrency(config(' vnd ')), 'VND');
    for (const store of [{}, { config: null }, config(null), config(''), config('VN'), config('1$2')]) assert.equal(storeCurrency(store), undefined);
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
