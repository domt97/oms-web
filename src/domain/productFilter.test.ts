import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyFilter, filterQuery, inCategory, NO_FILTER, parseFilter, priceScale, type ProductFilter } from './productFilter';

const categories = [{ id: 'coffee', name: 'Coffee', words: ['coffee'] }, { id: 'clothing', name: 'Clothing', words: ['tee'] }];
const item = (name: string, minPrice?: number | null, maxPrice = minPrice, storeId = 's1', currency = 'VND') => ({ name, minPrice, maxPrice, storeId, currency });
const names = (items: { name: string }[]) => items.map((i) => i.name);
const parse = (q: string) => parseFilter(new URLSearchParams(q), categories);
const filter = (part: Partial<ProductFilter>): ProductFilter => ({ ...NO_FILTER, ...part });
const apply = <T extends ReturnType<typeof item>>(items: T[], part: Partial<ProductFilter>, shops = ['s1', 's2']) => names(applyFilter(items, filter(part), categories, shops));

describe('filters in the URL', () => {
  it('reads and writes the same filters', () => {
    const f: ProductFilter = { q: 'cà phê & tea', category: 'coffee', min: 0, max: 500000, shops: ['a', 'b'], sort: 'price-desc' };
    assert.deepEqual(parse(filterQuery(f)), f);
  });
  it('leaves defaults out, and keeps old search links working', () => {
    assert.equal(filterQuery(NO_FILTER), '');
    assert.deepEqual(parse('?q=coffee'), filter({ q: 'coffee', category: undefined, min: undefined, max: undefined }));
  });
  it('ignores what is unknown or invalid', () => {
    for (const q of ['category=food', 'min=-5', 'min=1.5', 'max=abc', 'max=1e3', 'max=', 'min=9999999999999999', 'min=500&max=100', 'sort=name', 'shop=', 'x=1'])
      assert.equal(filterQuery(parse(q)), '', q);
  });
  it('takes a shop once', () => assert.deepEqual(parse('shop=a&shop=a&shop=b').shops, ['a', 'b']));
});

describe('product filter', () => {
  it('a price range matches when it overlaps, both ends included', () => {
    const items = [item('low', 100, 200), item('mid', 200, 400), item('high', 500)];
    assert.deepEqual(apply(items, { min: 200, max: 499 }), ['low', 'mid']);
    assert.deepEqual(apply(items, { min: 401 }), ['high']);
    assert.deepEqual(apply(items, { max: 100 }), ['low']);
    assert.deepEqual(apply(items, { min: 250, max: 300 }), ['mid']);
  });
  it('a product without a price only shows while no price is chosen', () => {
    const items = [item('none', null), item('free', 0), item('priced', 5)];
    assert.deepEqual(apply(items, {}), ['none', 'free', 'priced']);
    assert.deepEqual(apply(items, { min: 0 }), ['free', 'priced']);
  });
  it('several currencies: the price is not looked at (BR-MER-01)', () => {
    const items = [item('dong', 50000), item('dollar', 5, 5, 's1', 'USD')];
    assert.deepEqual(apply(items, { min: 1000 }), ['dong', 'dollar']);
    assert.deepEqual(apply(items, { sort: 'price-asc' }), ['dong', 'dollar']);
    assert.deepEqual(apply([...items].reverse(), { sort: 'price-desc' }), ['dollar', 'dong']);
    assert.equal(priceScale(items), undefined);
  });
  it('shops: any of the chosen ones; unknown ones are ignored', () => {
    const items = [item('a', 1, 1, 's1'), item('b', 1, 1, 's2')];
    assert.deepEqual(apply(items, { shops: ['s2'] }), ['b']);
    assert.deepEqual(apply(items, { shops: ['s1', 's2'] }), ['a', 'b']);
    assert.deepEqual(apply(items, { shops: ['gone'] }), ['a', 'b']);
    assert.deepEqual(apply(items, { shops: ['s3'] }, ['s1', 's2', 's3']), []);
  });
  it('sorts by the lowest price, without a price last both ways, and leaves the list it got alone', () => {
    const items = [item('b', 200, 900), item('none', null), item('a', 100), item('c', 300)];
    assert.deepEqual(apply(items, { sort: 'price-asc' }), ['a', 'b', 'c', 'none']);
    assert.deepEqual(apply(items, { sort: 'price-desc' }), ['c', 'b', 'a', 'none']);
    assert.deepEqual(names(items), ['b', 'none', 'a', 'c']);
  });
});

describe('category', () => {
  it('matches whole words and phrases of the name, without case and accents', () => {
    const c = { words: ['tee', 'cà phê'] };
    assert.ok(inCategory({ name: 'Heavy cotton TEE' }, c));
    assert.ok(inCategory({ name: 'CA PHE, sữa đá' }, c));
    assert.equal(inCategory({ name: 'Steel tumbler' }, c), false);
    assert.equal(inCategory({ name: 'Cà chua, phê' }, c), false);
  });
  it('filters the products', () => {
    assert.deepEqual(apply([item('Cotton tee', 1), item('Tea', 1)], { category: 'clothing' }), ['Cotton tee']);
  });
});

describe('price scale', () => {
  it('covers the highest price in round steps', () => {
    assert.deepEqual(priceScale([item('a', 89000), item('b', 120000, 2190000)], 4), { currency: 'VND', top: 2200000, step: 50000, bars: [2, 0, 0, 0] });
  });
  it('works for tiny and equal prices, with every product in a bar', () => {
    for (const price of [1, 7, 100, 999, 1e6, 123456789]) {
      const s = priceScale([item('a', price), item('b', price)], 5)!;
      assert.ok(s.top >= price && s.step >= 1 && s.top % s.step === 0 && s.top / s.step <= 125, `${price}: ${JSON.stringify(s)}`);
      assert.equal(s.bars.reduce((x, y) => x + y), 2);
    }
  });
  it('is missing without a price above 0', () => {
    assert.equal(priceScale([]), undefined);
    assert.equal(priceScale([item('a', null), item('b', 0)]), undefined);
  });
});
