import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SessionUser } from '../../domain/auth';
import type { MemberStore, Membership } from '../../domain/membership';
import { useKeyset, useObservable, type PagedState } from '../../shared/lib/async';
import { useServices } from '../../shared/lib/services';
import { createStockChanges, leaveQuestion, type StockChanges } from './products/stockChanges';

// Who is signed in, their merchants, their stores of the merchant in the URL, and their open stock changes: held once for the
// whole Seller Centre.

interface SellerData {
  user: SessionUser;
  memberships: PagedState<Membership>;
  merchantId: string | undefined;
  stores: PagedState<MemberStore>;
  stockChanges: StockChanges;
}

const SellerContext = createContext<SellerData | null>(null);

export function SellerDataProvider({ user, merchantId, children }: { user: SessionUser; merchantId: string | undefined; children: ReactNode }) {
  const { memberships, inventory } = useServices();
  const [stockChanges] = useState(() => createStockChanges(inventory));
  useAskBeforeUnload(stockChanges);
  const mine = useKeyset((after) => memberships.mine(after), user.userId);
  // The user's role in this merchant may be on a later page.
  const roleMissing = merchantId !== undefined && mine.hasMore && !mine.loading && !mine.error && !mine.items.some((m) => m.merchantId === merchantId);
  const { loadMore } = mine;
  useEffect(() => {
    if (roleMissing) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleMissing, mine.items.length]);
  const stores = useKeyset((after) => memberships.stores(merchantId ?? '', after), merchantId);
  return <SellerContext.Provider value={{ user, memberships: mine, merchantId, stores, stockChanges }}>{children}</SellerContext.Provider>;
}

function useSellerData(): SellerData {
  const d = useContext(SellerContext);
  if (!d) throw new Error('useSellerData() outside <SellerDataProvider>');
  return d;
}

export const useStaffUser = (): SessionUser => useSellerData().user;
export const useMemberships = (): PagedState<Membership> => useSellerData().memberships;

export const useStockChanges = (): StockChanges => useSellerData().stockChanges;

/** Asks before something that forgets an unanswered stock change (its key is only in memory); true = go on. */
export function useConfirmLosingChanges(): () => boolean {
  const { stockChanges } = useSellerData();
  return useCallback(() => {
    const question = leaveQuestion(stockChanges.get());
    return question === undefined || window.confirm(question);
  }, [stockChanges]);
}

/** Reload, close, and the links to the storefront. Best effort: the text is the browser's, and some (on phones) do not ask. */
function useAskBeforeUnload(stockChanges: StockChanges) {
  const open = leaveQuestion(useObservable(stockChanges)) !== undefined;
  useEffect(() => {
    if (!open) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true; // older browsers ask only then
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [open]);
}

/** The merchant in the URL as the signed-in member sees it. */
export function useMerchant() {
  const { merchantId, memberships, stores } = useSellerData();
  return { membership: memberships.items.find((m) => m.merchantId === merchantId), stores, reloadStores: stores.reload };
}
