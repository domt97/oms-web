import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { itemCount } from '../../domain/cart';
import { useObservable } from '../../shared/lib/async';
import { Link, navigate, Routes, useLocation, type Route } from '../../shared/lib/router';
import { useServices } from '../../shared/lib/services';
import { CartIcon, ReceiptIcon, SearchIcon, StoreIcon, UserIcon } from '../../shared/ui/icons';
import { Empty, Wordmark } from '../../shared/ui/ui';
import { CartPage } from './cart/CartPage';
import { CheckoutPage } from './checkout/CheckoutPage';
import { HomePage } from './home/HomePage';
import { LoginPage } from './account/LoginPage';
import { OrdersPage } from './orders/OrdersPage';
import { ProductPage } from './product/ProductPage';
import { SearchPage } from './search/SearchPage';
import { ShopPage } from './shop/ShopPage';

const routes: Route[] = [
  { path: '/', render: () => <HomePage /> },
  { path: '/search', render: () => <SearchPage /> },
  { path: '/shop/:merchantId/:storeId', render: (p) => <ShopPage merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: '/product/:merchantId/:storeId/:productId', render: (p) => <ProductPage merchantId={p.merchantId} storeId={p.storeId} productId={p.productId} /> },
  { path: '/cart', render: () => <CartPage /> },
  { path: '/checkout', render: () => <CheckoutPage /> },
  { path: '/orders', render: () => <OrdersPage /> },
  { path: '/login', render: () => <LoginPage /> },
];

export function StorefrontApp() {
  return (
    <div className="sf-app">
      <Header />
      <main className="container page" id="main">
        <Routes routes={routes} fallback={<Empty>Page not found. <Link to="/">Back to the home page</Link>.</Empty>} />
      </main>
      <Footer />
    </div>
  );
}

function Header() {
  const { cart, session } = useServices();
  const lines = useObservable(cart);
  const customer = useObservable(session);
  const { path, search } = useLocation();
  // Keep the box in sync with the URL, keyed on the string value (URLSearchParams is a new object each render).
  const urlQuery = path === '/search' ? (search.get('q') ?? '') : '';
  const [q, setQ] = useState(urlQuery);
  useEffect(() => {
    setQ(urlQuery);
  }, [urlQuery]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  };
  const count = itemCount(lines);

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
          <input id="sf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for milk tea, coffee, rice…" autoComplete="off" />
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
        <Link to="/cart" className="top-link" aria-label={customer ? `Cart, ${count} items` : 'Cart'}>
          <CartIcon size={22} /> <span className="hide-sm">Cart</span>
          {count > 0 && <span className="sf-count">{count > 99 ? '99+' : count}</span>}
        </Link>
        <Account />
      </div>
    </header>
  );
}

function Account() {
  const { session } = useServices();
  const customer = useObservable(session);
  const { path } = useLocation();
  if (!customer)
    return (
      <Link to={`/login?next=${encodeURIComponent(path)}`} className="top-link">
        <UserIcon /> Sign in
      </Link>
    );
  return (
    <>
      <span className="top-link hide-sm" style={{ cursor: 'default', color: 'var(--text)' }}>
        <UserIcon /> <span className="name">{customer.name}</span>
      </span>
      <button type="button" onClick={() => session.signOut()} className="top-link">
        Sign out
      </button>
    </>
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
