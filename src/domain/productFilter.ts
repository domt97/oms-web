import { normaliseSearch, type Category, type ProductSummary } from './catalog';

// The shopper's filters on the loaded products. They live in the URL, so Back, reload and shared links keep them.

export type ProductSort = 'newest' | 'price-asc' | 'price-desc';

export interface ProductFilter {
  q: string;
  /** Id of a known category. */
  category?: string;
  /** Whole amounts in the products' currency, inclusive. */
  min?: number;
  max?: number;
  /** Store ids; empty = every shop. */
  shops: string[];
  sort: ProductSort;
}

export const NO_FILTER: ProductFilter = { q: '', shops: [], sort: 'newest' };

type Filterable = Pick<ProductSummary, 'name' | 'storeId' | 'minPrice' | 'maxPrice' | 'currency'>;

function amount(text: string | null): number | undefined {
  if (!text || !/^\d{1,15}$/.test(text)) return undefined;
  return Number(text);
}

/** Reads the filters from a query string; what is unknown or invalid is ignored. */
export function parseFilter(search: URLSearchParams, categories: Pick<Category, 'id'>[]): ProductFilter {
  const category = search.get('category');
  const sort = search.get('sort');
  let min = amount(search.get('min'));
  let max = amount(search.get('max'));
  if (min !== undefined && max !== undefined && min > max) min = max = undefined;
  return {
    q: (search.get('q') ?? '').trim(),
    category: categories.some((c) => c.id === category) ? category! : undefined,
    min,
    max,
    shops: [...new Set(search.getAll('shop').filter(Boolean))],
    sort: sort === 'price-asc' || sort === 'price-desc' ? sort : 'newest',
  };
}

/** The query string of these filters ('' or '?…'); defaults are left out. */
export function filterQuery(f: ProductFilter): string {
  const out = new URLSearchParams();
  if (f.q) out.set('q', f.q);
  if (f.category) out.set('category', f.category);
  if (f.min !== undefined) out.set('min', String(f.min));
  if (f.max !== undefined) out.set('max', String(f.max));
  for (const s of f.shops) out.append('shop', s);
  if (f.sort !== 'newest') out.set('sort', f.sort);
  const text = out.toString();
  return text && `?${text}`;
}

/** Whole words of the product's name, without case and accents: "tee" is not in "steel". */
export function inCategory(p: Pick<ProductSummary, 'name'>, category: Pick<Category, 'words'>): boolean {
  const words = (text: string) => ` ${normaliseSearch(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  const name = words(p.name);
  return category.words.some((w) => name.includes(words(w)));
}

const lowest = (p: Filterable) => p.minPrice ?? p.maxPrice ?? undefined;
const highest = (p: Filterable) => p.maxPrice ?? p.minPrice ?? undefined;

/** The currency all priced products share; undefined when there is none or more than one (BR-MER-01). */
export function sharedCurrency(items: Filterable[]): string | undefined {
  const found = new Set(items.filter((p) => lowest(p) !== undefined).map((p) => p.currency));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * The products that match, sorted. `items` arrive newest first. A price range matches when it overlaps the chosen one; a
 * product without a price matches only when no price is chosen. Amounts of several currencies cannot be compared: then
 * the price is not looked at, neither to filter nor to sort. Shops that are not in `knownShops` are ignored.
 */
export function applyFilter<T extends Filterable>(items: T[], f: ProductFilter, categories: Category[], knownShops: string[]): T[] {
  const category = categories.find((c) => c.id === f.category);
  const shops = f.shops.filter((s) => knownShops.includes(s));
  const byPrice = (f.min !== undefined || f.max !== undefined) && sharedCurrency(items) !== undefined;
  const found = items.filter((p) => {
    if (category && !inCategory(p, category)) return false;
    if (shops.length > 0 && !shops.includes(p.storeId)) return false;
    if (!byPrice) return true;
    const lo = lowest(p);
    const hi = highest(p);
    return lo !== undefined && hi !== undefined && hi >= (f.min ?? 0) && lo <= (f.max ?? Infinity);
  });
  if (f.sort === 'newest' || sharedCurrency(items) === undefined) return found;
  // Without a price: last in both directions.
  const up = f.sort === 'price-asc';
  return found.sort((a, b) => {
    const x = lowest(a);
    const y = lowest(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return up ? x - y : y - x;
  });
}

export interface PriceScale {
  currency: string;
  /** The slider runs from 0 to `top` in steps of `step`. */
  top: number;
  step: number;
  /** Products per equal part of the scale, by their lowest price. */
  bars: number[];
}

/** The scale of the price filter, or undefined when prices cannot be compared or none is above 0. */
export function priceScale(items: Filterable[], bars = 16): PriceScale | undefined {
  const currency = sharedCurrency(items);
  const highestPrice = Math.max(0, ...items.map((p) => highest(p) ?? 0));
  if (!currency || highestPrice <= 0) return undefined;
  // 1, 2 or 5 times a power of ten, at least 1: about 50 to 125 steps.
  const raw = highestPrice / 100;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw)!);
  const top = Math.ceil(highestPrice / step) * step;
  const counts: number[] = new Array(bars).fill(0);
  for (const p of items) {
    const price = lowest(p);
    if (price !== undefined) counts[Math.min(bars - 1, Math.floor((price / top) * bars))]++;
  }
  return { currency, top, step, bars: counts };
}
