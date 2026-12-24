import { useEffect, useRef, useState } from 'react';
import type { Category } from '../../../domain/catalog';
import { applyFilter, filterQuery, inCategory, NO_FILTER, parseFilter, priceScale, sharedCurrency, type ProductFilter, type ProductSort } from '../../../domain/productFilter';
import { useAsync } from '../../../shared/lib/async';
import { plural } from '../../../shared/lib/format';
import { navigate, useLocation } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { ExternalIcon } from '../../../shared/ui/icons';
import { Empty, ErrorBox, Select } from '../../../shared/ui/ui';
import { PartialNotice, ProductGrid, ProductGridSkeleton } from '../components';
import { PriceFilter } from './PriceFilter';
import { ShopFilter } from './ShopFilter';

/** A moving price slider writes one step into the browser's history once it has rested this long. */
const REST_MS = 350;
type PriceRange = Pick<ProductFilter, 'min' | 'max'>;

/** `/` and `/search`: the loaded products, with the filters of the URL. */
export function ProductsPage() {
  const { catalog, categories } = useServices();
  const { path, search } = useLocation();
  const known = categories.list();
  const filter = parseFilter(search, known);
  const url = `${path}?${search}`;
  const result = useAsync(() => catalog.search(filter.q), [catalog, filter.q]);
  const shops = useAsync(() => catalog.listShops(), [catalog]);
  /** The price while the slider moves, for the URL it moves on: Back or a new search drops it. */
  const [moving, setMoving] = useState<{ on: string; range: PriceRange }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    return () => clearTimeout(timer.current);
  }, []);
  const [open, setOpen] = useState(false);

  const loaded = result.data?.items ?? [];
  // A shop may be listed without a loaded product, and the other way round when the list could not be read.
  const shopIds = shops.loading && !shops.data ? filter.shops : [...(shops.data?.items ?? []), ...loaded].map((s) => s.storeId);
  const shown: ProductFilter = moving?.on === url ? { ...filter, ...moving.range } : filter;
  const items = applyFilter(loaded, shown, known, shopIds);
  const shownCategories = known.filter((c) => c.id === filter.category || loaded.some((p) => inCategory(p, c)));
  const scale = priceScale(loaded);
  const go = (next: ProductFilter) => {
    clearTimeout(timer.current);
    setMoving(undefined);
    navigate(path + filterQuery(next));
  };
  const change = (part: Partial<ProductFilter>) => go({ ...shown, ...part });
  const latest = useRef({ url, change });
  latest.current = { url, change };
  const move = (range: PriceRange) => {
    setMoving({ on: url, range });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (latest.current.url === url) latest.current.change(range);
      else setMoving(undefined);
    }, REST_MS);
  };
  const mayComparePrices = loaded.length === 0 || sharedCurrency(loaded) !== undefined;

  return (
    <>
      <div className="sf-bar">
        <CategoryPills list={shownCategories} value={filter.category} onChange={(category) => change({ category })} />
        <label className="row small sf-sort">
          Sort
          <Select value={mayComparePrices ? filter.sort : 'newest'} onChange={(e) => change({ sort: e.target.value as ProductSort })}>
            <option value="newest">Newest</option>
            <option value="price-asc" disabled={!mayComparePrices}>Price: low to high</option>
            <option value="price-desc" disabled={!mayComparePrices}>Price: high to low</option>
          </Select>
        </label>
      </div>
      <div className="sf-browse">
        <button type="button" className="btn sf-filter-toggle" aria-expanded={open} aria-controls="filters" onClick={() => setOpen(!open)}>
          {open ? 'Hide filters' : 'Filter by price and shop'}
        </button>
        <aside id="filters" aria-label="Filters" className={open ? 'open' : undefined}>
          {scale && (
            <PriceFilter
              scale={scale}
              value={shown}
              onMove={move}
              onReset={() => change({ min: undefined, max: undefined })}
            />
          )}
          <ShopFilter shops={shops} value={filter.shops} onChange={(ids) => change({ shops: ids })} />
          <section className="card card-body">
            <h2>One cart, every shop</h2>
            <p className="muted">Each shop ships its own order. You can pay on delivery.</p>
          </section>
          <a href="/seller" className="card card-body sf-sell">
            Sell on OMS <ExternalIcon />
          </a>
        </aside>
        <section aria-labelledby="products" className="stack">
          <div>
            <h1 id="products" className={filter.q ? undefined : 'sr-only'}>
              {filter.q ? <>Results for “{filter.q}”</> : 'All products'}
            </h1>
            {result.data && (
              <p className="small muted" role="status">
                {plural(items.length, 'product')} · from the newest products of {plural(result.data.shopsSearched, 'shop')}
              </p>
            )}
          </div>
          {result.loading && !result.data ? (
            <ProductGridSkeleton />
          ) : result.error ? (
            <ErrorBox error={result.error} title="Could not load products" />
          ) : (
            <>
              <PartialNotice result={result.data!} />
              {items.length > 0 ? (
                <ProductGrid items={items} feature />
              ) : filterQuery({ ...shown, sort: 'newest' }) !== filterQuery(NO_FILTER) ? (
                <div className="card card-body sf-none">
                  {filter.q && loaded.length === 0 ? `No products match “${filter.q}”.` : 'Nothing matches these filters.'}
                  <button type="button" className="btn" onClick={() => go(NO_FILTER)}>
                    Show everything
                  </button>
                </div>
              ) : (
                <Empty>Nothing on sale yet.</Empty>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}

function CategoryPills({ list, value, onChange }: { list: Category[]; value?: string; onChange: (id?: string) => void }) {
  if (list.length === 0) return <span />;
  return (
    <div className="sf-pills" role="group" aria-label="Categories">
      {[{ id: undefined, name: 'All' }, ...list].map((c) => (
        <button key={c.id ?? ''} type="button" className="pill" aria-pressed={c.id === value} onClick={() => onChange(c.id)}>
          {c.name}
        </button>
      ))}
    </div>
  );
}
