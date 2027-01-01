import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createActivityReporter } from '../../shared/lib/activity';
import { retryLoadsAfterSignIn, useObservable } from '../../shared/lib/async';
import { Link, navigate, Routes, useLocation, type Route } from '../../shared/lib/router';
import { useServices } from '../../shared/lib/services';
import { CartIcon, ReceiptIcon, SearchIcon, StoreIcon, UserIcon } from '../../shared/ui/icons';
import { Empty, Wordmark } from '../../shared/ui/ui';
import { AccountPage } from './account/AccountPage';
import { ACCOUNT, loginPath } from './account/afterSignIn';
import { SignInPage } from './account/SignInPage';
import { CartPage } from './cart/CartPage';
import { CheckoutPage } from './checkout/CheckoutPage';
import { RealCheckoutPage } from './checkout/RealCheckoutPage';
import { CustomerOrderPage } from './orders/CustomerOrderPage';
import { CustomerOrdersPage } from './orders/CustomerOrdersPage';
import { OrdersPage } from './orders/OrdersPage';
import { ProductPage } from './product/ProductPage';
import { ProductsPage } from './products/ProductsPage';
import { ShopPage } from './shop/ShopPage';

const routes: Route[] = [
  { path: '/', render: () => <ProductsPage /> },
  { path: '/search', render: () => <ProductsPage /> },
  { path: '/shop/:merchantId/:storeId', render: (p) => <ShopPage merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: '/product/:merchantId/:storeId/:productId', render: (p) => <ProductPage merchantId={p.merchantId} storeId={p.storeId} productId={p.productId} /> },
  { path: '/cart', render: () => <CartPage /> },
  { path: '/login', render: () => <SignInPage /> },
  { path: '/sign-up', render: () => <SignInPage signUp /> },
  { path: ACCOUNT, render: () => <AccountPage /> },
];
const demoRoutes: Route[] = [...routes, { path: '/checkout', render: () => <CheckoutPage /> }, { path: '/orders', render: () => <OrdersPage /> }];
const realRoutes: Route[] = [
  ...routes,
  { path: '/checkout', render: () => <RealCheckoutPage /> },
  { path: '/orders', render: () => <CustomerOrdersPage /> },
  { path: '/orders/:orderId', render: (p) => <CustomerOrderPage orderId={p.orderId} /> },
];

/** BR-USR-17: browsing counts as activity, reported at most this often. */
const ACTIVITY_MS = 5 * 60_000;
const ACTIVITY_RETRY_MS = 30_000;
/** What only a person does. Not `scroll`: the router scrolls too. */
const ACTIVE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

/** Asks who is signed in when the storefront opens, then again while the shopper is active. The catalog's own calls do not touch the session. */
function useSessionWhileShopping() {
  const { auth } = useServices();
  useEffect(() => {
    const reporter = createActivityReporter({ report: auth.refresh, everyMs: ACTIVITY_MS, retryMs: ACTIVITY_RETRY_MS });
    reporter.active();
    const onActive = () => {
      if (auth.get().status !== 'signedOut') reporter.active();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onActive();
    };
    ACTIVE_EVENTS.forEach((e) => window.addEventListener(e, onActive, { passive: true }));
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      ACTIVE_EVENTS.forEach((e) => window.removeEventListener(e, onActive));
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [auth]);

  // The same user is back after the session had ended: what failed meanwhile is loaded again.
  const state = useObservable(auth);
  const ended = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (state.status === 'signedOut') ended.current = state.reason === 'expired' ? state.heldUser?.userId : undefined;
    else if (state.status === 'signedIn') {
      if (ended.current === state.user.userId) retryLoadsAfterSignIn();
      ended.current = undefined;
    }
  }, [state]);
}

/** Another tab or device may have changed the cart; asked for when the tab is shown, at most this often. */
const COUNT_MS = 30_000;

/** Keeps the number on the cart icon. It is not activity for the cart's 7 days (BR-CRT-05). */
function useCartCount() {
  const { cart, auth } = useServices();
  const { path } = useLocation();
  const state = useObservable(auth);
  const userId = state.status === 'signedIn' ? state.user.userId : undefined;
  useEffect(() => {
    if (userId) void cart.refreshCount();
  }, [cart, userId]);

  // The cart page loads again when the count is newer, so there every return counts.
  const onCartPage = path === '/cart';
  useEffect(() => {
    const reporter = createActivityReporter({ report: cart.refreshCount, everyMs: COUNT_MS, retryMs: COUNT_MS });
    const onShown = () => {
      if (document.visibilityState !== 'visible') return;
      if (onCartPage) void cart.refreshCount();
      else reporter.active();
    };
    window.addEventListener('focus', onShown);
    document.addEventListener('visibilitychange', onShown);
    return () => {
      window.removeEventListener('focus', onShown);
      document.removeEventListener('visibilitychange', onShown);
    };
  }, [cart, onCartPage]);
}

export function StorefrontApp() {
  const { flags } = useServices();
  useSessionWhileShopping();
  useCartCount();
  return (
    <div className="sf-app">
      <Header />
      <main className="container page" id="main">
        <Routes routes={flags.realCheckout ? realRoutes : demoRoutes} fallback={<Empty>Page not found. <Link to="/">Back to the home page</Link>.</Empty>} />
      </main>
      <Footer />
    </div>
  );
}

function Header() {
  const { cart } = useServices();
  /** Undefined: not known, or nobody is signed in. */
  const count = useObservable(cart)?.itemCount;
  const { path, search } = useLocation();
  // Keep the box in sync with the URL, keyed on the string value (URLSearchParams is a new object each render).
  const urlQuery = path === '/search' || path === '/' ? (search.get('q') ?? '') : '';
  const [q, setQ] = useState(urlQuery);
  useEffect(() => {
    setQ(urlQuery);
  }, [urlQuery]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <header className="sf-header">
      <div className="container">
        <Link to="/" className="logo" aria-label="OMS home">
          <Wordmark />
        </Link>
        <form className="sf-search" role="search" onSubmit={onSearch}>
          <label htmlFor="sf-q" className="sr-only">
            Search products
          </label>
          <input id="sf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for coffee, tees, keyboards…" autoComplete="off" />
          <button type="submit" aria-label="Search">
            <SearchIcon size={18} />
          </button>
        </form>
        <a href="/seller" className="top-link hide-sm">
          <StoreIcon /> Seller Centre
        </a>
        <Link to="/orders" className="top-link" aria-label="My orders">
          <ReceiptIcon /> <span className="hide-sm">Orders</span>
        </Link>
        <Link to="/cart" className="top-link" aria-label={count === undefined ? 'Cart' : `Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
          <CartIcon size={22} /> <span className="hide-sm">Cart</span>
          {count !== undefined && count > 0 && <span className="sf-count">{count > 99 ? '99+' : count}</span>}
        </Link>
        <Account />
      </div>
    </header>
  );
}

function Account() {
  const { auth } = useServices();
  const state = useObservable(auth);
  const { path } = useLocation();
  if (state.status === 'signedOut')
    return (
      <Link to={loginPath(path)} className="top-link">
        <UserIcon /> Sign in
      </Link>
    );
  // Not known yet, or nobody can say: neither "Sign in" nor a name.
  const name = state.status === 'signedIn' ? state.user.displayName : 'Account';
  return (
    <Link to={ACCOUNT} className="top-link" aria-label={state.status === 'signedIn' ? `Your account, ${name}` : 'Your account'}>
      <UserIcon /> <span className="name hide-sm">{name}</span>
    </Link>
  );
}

function Footer() {
  const col = (title: string, items: ReactNode[]) => (
    <div>
      <h3>{title}</h3>
      <ul>
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <footer className="sf-footer">
      <div className="container">
        {col('Customer service', ['Help centre', 'How to buy', 'Delivery', 'Returns & refunds'])}
        {col('About OMS', ['One cart for many shops', 'Each shop ships its own order', 'Prices in VND'])}
        {col('Sell on OMS', [<a href="/seller" key="s">Seller Centre</a>, 'Open a shop', 'Seller guide'])}
      </div>
    </footer>
  );
}
