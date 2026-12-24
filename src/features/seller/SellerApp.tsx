import { useEffect, useRef, useState, type ReactNode } from 'react';
import { accountError, sellerView, type AuthState, type StaffUser } from '../../domain/auth';
import { retryLoadsAfterSignIn, useAction, useObservable } from '../../shared/lib/async';
import { Link, matchPath, navigate, NavLink, Redirect, Routes, useLocation, type Route } from '../../shared/lib/router';
import { useServices } from '../../shared/lib/services';
import { BoxIcon, ExternalIcon, HomeIcon, LayersIcon, PauseIcon, ReceiptIcon, SettingsIcon, StoreIcon, UserIcon } from '../../shared/ui/icons';
import { Button, Empty, ErrorBox, Loading } from '../../shared/ui/ui';
import { Only, useMay } from './access';
import { ChangePasswordPage } from './account/ChangePasswordPage';
import { SignInForm } from './account/SignInForm';
import { SignUpForm } from './account/SignUpForm';
import { CollectionDetailPage } from './collections/CollectionDetailPage';
import { CollectionsPage } from './collections/CollectionsPage';
import { MerchantHomePage } from './merchants/MerchantHomePage';
import { AcceptInvitationPage } from './members/AcceptInvitationPage';
import { MembersPage } from './members/MembersPage';
import { StoreOrdersPage } from './orders/StoreOrdersPage';
import { storeBase } from './paths';
import { SellerDataProvider, useConfirmLosingChanges, useMemberships, useMerchant, useStaffUser } from './membership';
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
  const view = sellerView(state);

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
      {view.show === 'unavailable' && state.status === 'unavailable' && (
        <div className="sf-auth stack">
          <ErrorBox error={state.error} title="Cannot check whether you are signed in" />
          <div>
            <Button onClick={() => void auth.refresh()}>Try again</Button>
          </div>
        </div>
      )}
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
          onCreated={(username) => {
            setCreated(username);
            navigate(SIGN_IN);
          }}
        />
      ) : (
        <SignInForm
          key={created ?? ''}
          reason={state.reason}
          othersMayBeSignedIn={state.othersMayBeSignedIn}
          initialUsername={created ?? state.heldUser?.displayName ?? ''}
          created={created !== undefined}
        />
      )}
    </main>
  );
}

function SellerPages({ user }: { user: StaffUser }) {
  const { path } = useLocation();
  const { merchantId } = useCurrentIds();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    setMenuOpen(false);
  }, [path]);

  return (
    <SellerDataProvider user={user} merchantId={merchantId}>
      <div className="sc">
        <Sidebar open={menuOpen} />
        <div className="sc-main">
          <header className="sc-top">
            <button type="button" className="btn btn-sm sc-menu-btn" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-controls="sc-side">
              Menu
            </button>
            <MerchantBadge />
            <span className="spacer" />
            <a href="/" className="btn btn-sm">
              <ExternalIcon size={16} /> <span className="hide-sm">View storefront</span>
            </a>
            <AccountLinks />
          </header>
          <main className="sc-content" id="main">
            <Routes routes={routes} fallback={<Empty>Page not found. <Link to="/seller">Back to the Seller Centre</Link>.</Empty>} />
          </main>
        </div>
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
      <Link to="/seller/change-password" className="small" title="Your account: password, sign out everywhere">
        {user.displayName}
      </Link>
      <Button size="sm" loading={signOut.pending} onClick={() => mayForget() && void signOut.run()}>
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

function MerchantBadge() {
  const memberships = useMemberships();
  const { membership } = useMerchant();
  if (!membership) return <strong>Seller Centre</strong>;
  return (
    <div className="row">
      <span className="muted hide-sm">Merchant</span>
      <strong>{membership.merchantName}</strong>
      {(memberships.items.length > 1 || memberships.hasMore) && (
        <Link to="/seller/merchants" className="small">
          Switch
        </Link>
      )}
    </div>
  );
}

function Sidebar({ open }: { open: boolean }) {
  const { merchantId, storeId } = useCurrentIds();
  const { stores } = useMerchant();
  const may = useMay();

  const item = (to: string, icon: ReactNode, label: string, exact = false) => (
    <NavLink to={to} className="sc-nav" exact={exact}>
      {icon} {label}
    </NavLink>
  );

  return (
    <aside className="sc-side" id="sc-side" data-open={open} aria-label="Seller Centre navigation">
      <Link to="/seller" className="sc-brand">
        <span className="mark" aria-hidden>
          O
        </span>
        Seller Centre
      </Link>

      {merchantId ? (
        <>
          <nav className="sc-group" aria-label="Merchant">
            <span className="sc-group-title">Merchant</span>
            {item(`/seller/m/${merchantId}`, <HomeIcon size={18} />, 'Stores', true)}
            {may('createStore') && item(`/seller/m/${merchantId}/stores/new`, <StoreIcon size={18} />, 'New store', true)}
            {may('manageMembers') && item(`/seller/m/${merchantId}/members`, <UserIcon size={18} />, 'Members')}
            {item('/seller/merchants', <LayersIcon size={18} />, 'All merchants', true)}
          </nav>

          <div className="sc-store-pick">
            <label htmlFor="sc-store">Store</label>
            <select
              id="sc-store"
              value={storeId ?? ''}
              onChange={(e) => e.target.value && navigate(storeBase(merchantId, e.target.value))}
            >
              <option value="">{stores.items.length ? 'Choose a store…' : stores.loaded ? 'No stores yet' : 'Stores not loaded'}</option>
              {storeId && !stores.items.some((s) => s.id === storeId) && <option value={storeId}>This store</option>}
              {stores.items.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {stores.hasMore && <Link to={`/seller/m/${merchantId}`}>More stores…</Link>}
          </div>

          {storeId && (
            <nav className="sc-group" aria-label="Store">
              <span className="sc-group-title">This store</span>
              {item(storeBase(merchantId, storeId), <StoreIcon size={18} />, 'Overview', true)}
              {item(`${storeBase(merchantId, storeId)}/orders`, <ReceiptIcon size={18} />, 'Orders')}
              {item(`${storeBase(merchantId, storeId)}/products`, <BoxIcon size={18} />, 'Products & stock')}
              {item(`${storeBase(merchantId, storeId)}/collections`, <LayersIcon size={18} />, 'Collections')}
              {may('manageStore') && item(`${storeBase(merchantId, storeId)}/settings`, <SettingsIcon size={18} />, 'Settings & hours')}
              {may('manageStore') && item(`${storeBase(merchantId, storeId)}/closures`, <PauseIcon size={18} />, 'Closures')}
            </nav>
          )}
        </>
      ) : (
        <nav className="sc-group">{item('/seller/merchants', <HomeIcon size={18} />, 'Your merchants')}</nav>
      )}
    </aside>
  );
}
