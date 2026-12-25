import { useEffect, useRef, useState } from 'react';
import { accountError, sessionView, type AuthState, type SessionUser } from '../../domain/auth';
import { SessionUnavailable } from '../../shared/account/SessionUnavailable';
import { SignInForm } from '../../shared/account/SignInForm';
import { SignUpForm } from '../../shared/account/SignUpForm';
import { retryLoadsAfterSignIn, useAction, useObservable } from '../../shared/lib/async';
import { Link, matchPath, navigate, NavLink, Redirect, Routes, useLocation, type Route } from '../../shared/lib/router';
import { useServices } from '../../shared/lib/services';
import { ChevronDown, ExternalIcon, StoreIcon, UserIcon } from '../../shared/ui/icons';
import { Button, Empty, ErrorBox, Loading, Wordmark } from '../../shared/ui/ui';
import { Only, useMay } from './access';
import { ChangePasswordPage } from './account/ChangePasswordPage';
import { CollectionDetailPage } from './collections/CollectionDetailPage';
import { CollectionsPage } from './collections/CollectionsPage';
import { MerchantHomePage } from './merchants/MerchantHomePage';
import { AcceptInvitationPage } from './members/AcceptInvitationPage';
import { MembersPage } from './members/MembersPage';
import { StoreOrdersPage } from './orders/StoreOrdersPage';
import { storeBase } from './paths';
import { SellerDataProvider, useConfirmLosingChanges, useMerchant, useStaffUser } from './membership';
import { MerchantsPage, SellerHome } from './merchants/MerchantsPage';
import { ProductCreatePage } from './products/ProductCreatePage';
import { ProductDetailPage } from './products/ProductDetailPage';
import { ProductEditPage } from './products/ProductEditPage';
import { ProductsPage } from './products/ProductsPage';
import { StoreClosuresPage } from './stores/StoreClosuresPage';
import { StoreCreatePage } from './stores/StoreCreatePage';
import { StoreOverviewPage } from './stores/StoreOverviewPage';
import { StoreSettingsPage } from './stores/StoreSettingsPage';

const M = '/seller/m/:merchantId';
const S = `${M}/s/:storeId`;

const SIGN_IN = '/seller/sign-in';
const SIGN_UP = '/seller/sign-up';

const routes: Route[] = [
  { path: '/seller', render: () => <SellerHome /> },
  // Signed in already (or just now):
  { path: SIGN_IN, render: () => <Redirect to="/seller" /> },
  { path: SIGN_UP, render: () => <Redirect to="/seller" /> },
  { path: '/seller/change-password', render: () => <ChangePasswordPage /> },
  { path: '/seller/merchants', render: () => <MerchantsPage /> },
  { path: '/seller/accept-invitation', render: () => <AcceptInvitationPage /> },
  { path: M, render: (p) => <MerchantHomePage merchantId={p.merchantId} /> },
  { path: `${M}/stores/new`, render: (p) => <Only action="createStore"><StoreCreatePage merchantId={p.merchantId} /></Only> },
  { path: `${M}/members`, render: (p) => <Only action="manageMembers"><MembersPage merchantId={p.merchantId} /></Only> },
  { path: S, render: (p) => <StoreOverviewPage merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: `${S}/orders`, render: (p) => <StoreOrdersPage key={p.storeId} merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: `${S}/products`, render: (p) => <ProductsPage merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: `${S}/products/new`, render: (p) => <Only action="manageCatalog"><ProductCreatePage merchantId={p.merchantId} storeId={p.storeId} /></Only> },
  { path: `${S}/products/:productId`, render: (p) => <ProductDetailPage merchantId={p.merchantId} storeId={p.storeId} productId={p.productId} /> },
  { path: `${S}/products/:productId/edit`, render: (p) => <Only action="manageCatalog"><ProductEditPage merchantId={p.merchantId} storeId={p.storeId} productId={p.productId} /></Only> },
  { path: `${S}/collections`, render: (p) => <CollectionsPage merchantId={p.merchantId} storeId={p.storeId} /> },
  { path: `${S}/collections/:collectionId`, render: (p) => <CollectionDetailPage merchantId={p.merchantId} storeId={p.storeId} collectionId={p.collectionId} /> },
  { path: `${S}/settings`, render: (p) => <Only action="manageStore"><StoreSettingsPage merchantId={p.merchantId} storeId={p.storeId} /></Only> },
  { path: `${S}/closures`, render: (p) => <Only action="manageStore"><StoreClosuresPage merchantId={p.merchantId} storeId={p.storeId} /></Only> },
];

/**
 * The guard: nothing but the account forms until someone is signed in. For the user's convenience only, the server
 * authorises every call. Signed out, the form is shown at whatever URL was opened, so there is no return address to check.
 */
export function SellerApp() {
  const { auth } = useServices();
  const state = useObservable(auth);
  const view = sessionView(state);

  // Another tab may have signed out, or signed in as someone else.
  useEffect(() => {
    void auth.refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void auth.refresh();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [auth]);

  useLeaveOldPages(state);

  return (
    <>
      {view.show === 'loading' && <Loading />}
      {state.status === 'unavailable' && <SessionUnavailable error={state.error} />}
      {view.show === 'signIn' && state.status === 'signedOut' && <AccountForms state={state} />}
      {/* Expired: the pages stay mounted, unseen, so a half-filled form survives for the same user. */}
      {view.pagesOf && (
        <div key={view.pagesOf.userId} hidden={view.hidden} inert={view.hidden}>
          <SellerPages user={view.pagesOf} />
        </div>
      )}
    </>
  );
}

/** After a sign-out, or when someone else signs in, the URL of the previous user's page is left too. */
function useLeaveOldPages(state: AuthState) {
  const last = useRef<string | undefined>(undefined);
  const expired = useRef(false);
  useEffect(() => {
    if (state.status === 'signedOut') {
      expired.current = state.reason === 'expired';
      if (!expired.current && state.reason !== 'none') navigate(SIGN_IN, { replace: true });
    } else if (state.status === 'signedIn') {
      const { userId } = state.user;
      if (last.current !== undefined && last.current !== userId) navigate('/seller', { replace: true });
      else if (expired.current) retryLoadsAfterSignIn();
      expired.current = false;
      last.current = userId;
    }
  }, [state]);
}

function AccountForms({ state }: { state: Extract<AuthState, { status: 'signedOut' }> }) {
  const { path } = useLocation();
  // In memory, not in the URL: a username is personal data.
  const [created, setCreated] = useState<string>();
  return (
    <main>
      {path === SIGN_UP && state.reason !== 'expired' ? (
        <SignUpForm
          title="Create a Seller Centre account"
          signInPath={SIGN_IN}
          onCreated={(username) => {
            setCreated(username);
            navigate(SIGN_IN);
          }}
        />
      ) : (
        <SignInForm
          key={created ?? ''}
          title="Sign in to the Seller Centre"
          signUpPath={SIGN_UP}
          reason={state.reason}
          othersMayBeSignedIn={state.othersMayBeSignedIn}
          initialUsername={created ?? state.heldUser?.displayName ?? ''}
          created={created !== undefined}
        />
      )}
    </main>
  );
}

function SellerPages({ user }: { user: SessionUser }) {
  const { merchantId } = useCurrentIds();
  return (
    <SellerDataProvider user={user} merchantId={merchantId}>
      <header className="sc-top">
        <div className="container">
          <Link to="/seller" className="logo" aria-label="Seller Centre home">
            <Wordmark />
            <small className="hide-sm">Seller Centre</small>
          </Link>
          <StoreMenu />
          <span className="spacer" />
          <a href="/" className="top-link" aria-label="View storefront">
            <ExternalIcon /> <span className="hide-sm">View storefront</span>
          </a>
          <AccountLinks />
        </div>
      </header>
      <div className="container sc-content">
        <Pills />
        <main id="main">
          <Routes routes={routes} fallback={<Empty>Page not found. <Link to="/seller">Back to the Seller Centre</Link>.</Empty>} />
        </main>
      </div>
    </SellerDataProvider>
  );
}

function AccountLinks() {
  const { auth } = useServices();
  const user = useStaffUser();
  const signOut = useAction(auth.logout);
  const mayForget = useConfirmLosingChanges();
  return (
    <>
      <Link to="/seller/change-password" className="top-link" title="Your account: password, sign out everywhere" aria-label={`Your account, ${user.displayName}`}>
        <UserIcon /> <span className="name hide-sm">{user.displayName}</span>
      </Link>
      <Button loading={signOut.pending} onClick={() => mayForget() && void signOut.run()}>
        Sign out
      </Button>
      {signOut.error && <ErrorBox error={accountError('signOut', signOut.error)} />}
    </>
  );
}

function useCurrentIds() {
  const { path } = useLocation();
  const store = matchPath(`${S}/*`, path) ?? matchPath(S, path);
  const merchant = store ?? matchPath(`${M}/*`, path) ?? matchPath(M, path);
  return { merchantId: merchant?.merchantId, storeId: store?.storeId };
}

/** The merchant and store being worked on; opens a list to go to another one. */
function StoreMenu() {
  const { path } = useLocation();
  const { merchantId, storeId } = useCurrentIds();
  const { membership, stores } = useMerchant();
  const may = useMay();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [path]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!merchantId) return null;
  const base = `/seller/m/${merchantId}`;
  const merchantName = membership?.merchantName ?? 'This merchant';
  const listed = stores.items.some((s) => s.id === storeId);
  const storeName = storeId && (stores.items.find((s) => s.id === storeId)?.name ?? 'This store');
  const item = (to: string, label: string, current: boolean) => (
    <Link key={`${label} ${to}`} to={to} aria-current={current ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <div
      className="sc-pick"
      ref={box}
      // The keyboard leaves the button or the list, in either direction.
      onBlur={(e) => e.relatedTarget && !box.current?.contains(e.relatedTarget) && setOpen(false)}
    >
      <button ref={button} type="button" className="btn" aria-expanded={open} aria-controls="sc-menu" onClick={() => setOpen((o) => !o)}>
        <StoreIcon />
        <span className="label">
          {storeName ?? merchantName}
          {storeName && <span className="hide-sm"> · {merchantName}</span>}
        </span>
        <span className="sr-only">Change store</span>
        <ChevronDown size={18} />
      </button>
      {open && (
        <nav
          id="sc-menu"
          className="sc-menu"
          aria-label="Merchant and stores"
          // Also when the link leads to the page on screen.
          onClick={(e) => (e.target as Element).closest('a') && setOpen(false)}
        >
          <div className="sc-menu-title">Stores of {merchantName}</div>
          {storeId && !listed && item(storeBase(merchantId, storeId), 'This store', true)}
          {stores.items.map((s) => item(storeBase(merchantId, s.id), s.name, s.id === storeId))}
          {stores.items.length === 0 && <p>{stores.loaded ? 'No stores yet' : 'Stores not loaded'}</p>}
          {stores.hasMore && item(base, 'More stores…', false)}
          <hr />
          {item(base, 'All stores', path === base)}
          {may('createStore') && item(`${base}/stores/new`, 'New store', path === `${base}/stores/new`)}
          {may('manageMembers') && item(`${base}/members`, 'Members', path === `${base}/members`)}
          {item('/seller/merchants', 'All merchants', false)}
        </nav>
      )}
    </div>
  );
}

/** The pages of the open store, or of the merchant when no store is open. */
function Pills() {
  const { merchantId, storeId } = useCurrentIds();
  const may = useMay();
  const pill = (to: string, label: string, exact = false) => (
    <NavLink to={to} className="sc-pill" exact={exact}>
      {label}
    </NavLink>
  );
  if (!merchantId) return <nav className="sc-pills" aria-label="Seller Centre">{pill('/seller/merchants', 'Your merchants')}</nav>;
  if (!storeId)
    return (
      <nav className="sc-pills" aria-label="Merchant">
        {pill(`/seller/m/${merchantId}`, 'Stores', true)}
        {may('createStore') && pill(`/seller/m/${merchantId}/stores/new`, 'New store', true)}
        {may('manageMembers') && pill(`/seller/m/${merchantId}/members`, 'Members')}
      </nav>
    );
  const base = storeBase(merchantId, storeId);
  return (
    <nav className="sc-pills" aria-label="This store">
      {pill(base, 'Overview', true)}
      {pill(`${base}/orders`, 'Orders')}
      {pill(`${base}/products`, 'Products & stock')}
      {pill(`${base}/collections`, 'Collections')}
      {may('manageStore') && pill(`${base}/settings`, 'Settings & hours')}
      {may('manageStore') && pill(`${base}/closures`, 'Closures')}
    </nav>
  );
}
