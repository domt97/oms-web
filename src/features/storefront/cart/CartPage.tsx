import { cartLoadError, hasUnknownFacts, lineIssues, storeIssues, MAX_LINE_QUANTITY, type Cart as CartShown, type CartIssue, type CartLine, type CartStore } from '../../../domain/cart';
import { formatMoney } from '../../../domain/money';
import { plural } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { StoreIcon } from '../../../shared/ui/icons';
import { Button, ButtonLink, Card, Empty, Img, Loading, Notice } from '../../../shared/ui/ui';
import { RequireSignIn } from '../account/RequireSignIn';
import { productPath, shopPath } from '../components';
import { useCart } from './useCart';

export function CartPage() {
  return (
    <RequireSignIn what="your cart">
      {(user) => <Cart userId={user.userId} />}
    </RequireSignIn>
  );
}

function Cart({ userId }: { userId: string }) {
  const { shown, error, loading, reload, problem, changing, changeOf, setQuantity, remove } = useCart(userId);
  const loadProblem = error && (
    <Notice tone="error">
      <strong>Could not load your cart.</strong> {cartLoadError(error)}{' '}
      <Button size="sm" onClick={reload}>
        Try again
      </Button>
    </Notice>
  );
  if (!shown) return loadProblem || <Loading />;
  if (shown.stores.length === 0)
    return (
      <div className="stack">
        {loadProblem}
        {problem && <Notice tone="error">{problem}</Notice>}
        <EmptyCart closed={shown.closedCart} />
      </div>
    );

  const updating = changing || loading;
  const shops = shown.stores.length;
  return (
    <>
      <div className="page-header">
        <div>
          <h1>Shopping cart</h1>
          <div className="sub">
            {plural(shown.itemCount, 'item')} from {plural(shops, 'shop')} — each shop gets its own order
          </div>
        </div>
        <Link to="/orders">My orders</Link>
      </div>
      <div className="grid grid-checkout">
        <div className="stack">
          {loadProblem}
          {problem && <Notice tone="error">{problem}</Notice>}
          {hasUnknownFacts(shown) && !error && (
            <Notice tone="warn">
              Some prices or stock could not be checked right now. They are checked again before you order.{' '}
              <Button size="sm" loading={loading} onClick={reload}>
                Try again
              </Button>
            </Notice>
          )}
          {shown.stores.map((s) => (
            <section key={s.storeId} className="sf-cart-shop" aria-label={s.storeName}>
              <header>
                <StoreIcon size={18} />
                <Link to={shopPath(s)}>
                  <strong>{s.storeName}</strong>
                </Link>
                <Issues issues={storeIssues(s)} />
              </header>
              {s.lines.map((l) => (
                <Line key={l.lineId} store={s} line={l} change={changeOf(l.lineId)} onQuantity={(q) => setQuantity(l.lineId, q)} onRemove={() => void remove(l.lineId)} />
              ))}
              <div className="card-body row between" style={{ borderTop: '1px solid var(--border)' }}>
                <span className="muted">Shop subtotal</span>
                <strong>{formatMoney(s.subtotal, s.currency)}</strong>
              </div>
            </section>
          ))}
        </div>

        <Summary cart={shown} updating={updating} />
      </div>
    </>
  );
}

function EmptyCart({ closed }: { closed: CartShown['closedCart'] }) {
  return (
    <Empty>
      <div className="stack" style={{ alignItems: 'center' }}>
        <span>{closed ? `Your cart was closed after 7 days without activity. It had ${plural(closed.itemCount, 'item')}.` : 'Your cart is empty.'}</span>
        <ButtonLink to="/" variant="primary">
          Start shopping
        </ButtonLink>
      </div>
    </Empty>
  );
}

function Issues({ issues }: { issues: CartIssue[] }) {
  return issues.map((i) => (
    <div key={i.text} className={`sf-issue${i.blocking ? '' : ' info'}`}>
      {i.text}
    </div>
  ));
}

interface LineProps {
  store: CartStore;
  line: CartLine;
  change: { quantity?: number; removing?: boolean } | undefined;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
}

function Line({ store, line: l, change, onQuantity, onRemove }: LineProps) {
  const quantity = change?.quantity ?? l.quantity;
  const removing = !!change?.removing;
  const name = [l.productName, l.skuName].filter(Boolean).join(', ');
  return (
    <div className="sf-line">
      <Img src={l.thumbnailUrl} alt="" />
      <div style={{ minWidth: 0 }}>
        <Link to={productPath({ merchantId: store.merchantId, storeId: store.storeId, id: l.productId })} style={{ color: 'var(--text)' }}>
          {l.productName}
        </Link>
        {l.skuName && <div className="small muted">{l.skuName}</div>}
        <div className="small">{formatMoney(l.price, l.currency)}</div>
        <Issues issues={lineIssues(l)} />
      </div>
      <div className="row">
        <div className="qty">
          <button type="button" onClick={() => onQuantity(quantity - 1)} aria-label={`Decrease ${name}`} disabled={removing || quantity <= 1}>
            −
          </button>
          <span aria-live="polite">{quantity}</span>
          <button type="button" onClick={() => onQuantity(quantity + 1)} aria-label={`Increase ${name}`} disabled={removing || quantity >= MAX_LINE_QUANTITY}>
            +
          </button>
        </div>
        <Button size="sm" variant="ghost" loading={removing} onClick={onRemove} aria-label={`Remove ${name}`}>
          Remove
        </Button>
      </div>
      <div className="price right">{change ? '…' : formatMoney(l.lineTotal, l.currency)}</div>
    </div>
  );
}

function Summary({ cart, updating }: { cart: CartShown; updating: boolean }) {
  const orders = plural(cart.stores.length, 'order');
  return (
    <div className="sf-summary">
      <Card title="Summary">
        <div className="stack">
          <div className="row between">
            <span className="muted">Delivery</span>
            <span className="small muted">Calculated at checkout</span>
          </div>
          <span className="small muted">Prices are indicative; each shop's current price applies to the order.</span>
          <div className="row between" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <strong>Subtotal ({plural(cart.itemCount, 'item')})</strong>
            <span className="price" style={{ fontSize: 20 }}>
              {updating ? '…' : formatMoney(cart.total, cart.currency)}
            </span>
          </div>
          {cart.checkoutBlocked && <div className="sf-issue">Fix or remove the flagged items to continue.</div>}
          {cart.checkoutBlocked || updating ? (
            <Button variant="primary" disabled>
              {updating ? 'Updating…' : 'Check out'}
            </Button>
          ) : (
            <ButtonLink to="/checkout" variant="primary">
              Check out ({orders})
            </ButtonLink>
          )}
        </div>
      </Card>
    </div>
  );
}
