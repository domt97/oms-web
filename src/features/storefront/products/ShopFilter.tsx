import type { CatalogResult, Shop } from '../../../ports';
import type { AsyncState } from '../../../shared/lib/async';
import { Link } from '../../../shared/lib/router';
import { ErrorBox, Loading } from '../../../shared/ui/ui';
import { ShopAvatar, shopPath } from '../components';

/** Every listed shop, also one without loaded products: the box filters, the name opens the shop. Nothing ticked = all. */
export function ShopFilter({ shops, value, onChange }: { shops: AsyncState<CatalogResult<Shop>>; value: string[]; onChange: (storeIds: string[]) => void }) {
  return (
    <section className="card card-body">
      <h2>Shops</h2>
      {shops.error ? (
        <ErrorBox error={shops.error} title="Could not load the shops" />
      ) : !shops.data ? (
        <Loading />
      ) : shops.data.items.length === 0 ? (
        <p className="muted">No shops yet. Sellers can open one in the Seller Centre.</p>
      ) : (
        <ul className="sf-shop-list">
          {shops.data.items.map((s) => (
            <li key={s.storeId}>
              <ShopAvatar name={s.name} />
              <span className="name">
                <Link to={shopPath(s)}>{s.name}</Link>
                {s.error && <span className="small muted">Could not load this shop</span>}
              </span>
              <label>
                <input
                  type="checkbox"
                  aria-label={`Only show ${s.name}`}
                  checked={value.includes(s.storeId)}
                  onChange={(e) => onChange(e.target.checked ? [...value, s.storeId] : value.filter((id) => id !== s.storeId))}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
