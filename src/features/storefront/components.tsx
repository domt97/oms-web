import { safeImageUrl } from '../../domain/catalog';
import { formatFromPrice } from '../../domain/money';
import { stockLabel, stockLevel } from '../../domain/inventory';
import type { CatalogResult, ProductCard as Card } from '../../ports';
import { Link } from '../../shared/lib/router';
import { plural } from '../../shared/lib/format';
import { Img, Notice, Skeleton } from '../../shared/ui/ui';

export const productPath = (p: { merchantId: string; storeId: string; id: string }) => `/product/${p.merchantId}/${p.storeId}/${p.id}`;
export const shopPath = (s: { merchantId: string; storeId: string }) => `/shop/${s.merchantId}/${s.storeId}`;

/** The cart takes the items of a closed shop, its checkout waits (BR-STO-02). Pre-order is not built (BR-STO-06). */
export const CLOSED_NOW = 'you can add items and check out when it opens';

/** `large`: the photo fills the card (layout, not promotion). */
export function ProductCard({ product, showShop = true, large }: { product: Card; showShop?: boolean; large?: boolean }) {
  return (
    <Link to={productPath(product)} className={large ? 'sf-card large' : 'sf-card'}>
      <Img src={product.thumbnailUrl} alt="" />
      <div className="body">
        <div className="name">{product.name}</div>
        {showShop && <div className="shop">{product.shopName}</div>}
        <div className="price">{formatFromPrice(product.minPrice, product.maxPrice, product.currency)}</div>
      </div>
    </Link>
  );
}

/** `feature`: the fifth card is large when it has a photo. */
export function ProductGrid({ items, showShop, feature }: { items: Card[]; showShop?: boolean; feature?: boolean }) {
  return (
    <div className="sf-grid">
      {items.map((p, i) => (
        <ProductCard key={p.id} product={p} showShop={showShop} large={feature && i === 4 && !!safeImageUrl(p.thumbnailUrl)} />
      ))}
    </div>
  );
}

export function ProductGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="sf-grid" aria-busy="true" aria-label="Loading products">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="sf-card">
          <div className="thumb" />
          <div className="body">
            <Skeleton height={14} />
            <Skeleton height={14} width="60%" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ShopAvatar({ name }: { name: string }) {
  return (
    <span className="sf-avatar" aria-hidden>
      {name.trim().slice(0, 1).toUpperCase() || '?'}
    </span>
  );
}

/** Says when a fan-out result is partial (temporary catalog, docs/architecture.md §4.1). */
export function PartialNotice({ result }: { result: Pick<CatalogResult<unknown>, 'shopsFailed' | 'shopsSearched'> }) {
  if (result.shopsFailed === 0) return null;
  return (
    <Notice tone="warn">
      {plural(result.shopsFailed, 'shop')} of {result.shopsSearched} could not be loaded; results may be incomplete.
    </Notice>
  );
}

/** Stock as shoppers see it (decision 2026-10-27): a status, not a count. */
export function StockText({ available }: { available: number | null | undefined }) {
  const level = stockLevel(available);
  const label = stockLabel(level);
  if (!label) return null;
  const color = level.kind === 'sold_out' || level.kind === 'not_available' ? 'var(--danger)' : level.kind === 'low' ? 'var(--warn)' : 'var(--ok)';
  return (
    <span className="small" style={{ color, fontWeight: 600 }}>
      {label}
    </span>
  );
}
