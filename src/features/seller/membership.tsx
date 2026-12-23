import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { StaffUser } from '../../domain/auth';
import type { MemberStore, Membership } from '../../domain/membership';
import { useKeyset, type PagedState } from '../../shared/lib/async';
import { useServices } from '../../shared/lib/services';

// Who is signed in, their merchants, and their stores of the merchant in the URL: loaded once for the whole Seller Centre.

interface SellerData {
  user: StaffUser;
  memberships: PagedState<Membership>;
  merchantId: string | undefined;
  stores: PagedState<MemberStore>;
}

const SellerContext = createContext<SellerData | null>(null);

export function SellerDataProvider({ user, merchantId, children }: { user: StaffUser; merchantId: string | undefined; children: ReactNode }) {
  const { memberships } = useServices();
  const mine = useKeyset((after) => memberships.mine(after), user.userId);
  // The user's role in this merchant may be on a later page.
  const roleMissing = merchantId !== undefined && mine.hasMore && !mine.loading && !mine.error && !mine.items.some((m) => m.merchantId === merchantId);
  const { loadMore } = mine;
  useEffect(() => {
    if (roleMissing) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleMissing, mine.items.length]);
  const stores = useKeyset((after) => memberships.stores(merchantId ?? '', after), merchantId);
  return <SellerContext.Provider value={{ user, memberships: mine, merchantId, stores }}>{children}</SellerContext.Provider>;
}

function useSellerData(): SellerData {
  const d = useContext(SellerContext);
  if (!d) throw new Error('useSellerData() outside <SellerDataProvider>');
  return d;
}

export const useStaffUser = (): StaffUser => useSellerData().user;
export const useMemberships = (): PagedState<Membership> => useSellerData().memberships;

/** The merchant in the URL as the signed-in member sees it. */
export function useMerchant() {
  const { merchantId, memberships, stores } = useSellerData();
  return { membership: memberships.items.find((m) => m.merchantId === merchantId), stores, reloadStores: stores.reload };
}
