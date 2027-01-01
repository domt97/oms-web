import { newerCount, type Cart, type CartCount, type CountedAnswer } from '../../../domain/cart';
import type { AuthState } from '../../../domain/auth';
import type { CartPort, Observable } from '../../../ports';
import type { HttpClient } from '../client';
import { createOwnData } from '../ownData';

// cart-service: the signed-in customer's own cart (ADR 0011; oms-workspace, integration.md → REST — cart-service).
const ME = '/v1/cart/me';

interface SummaryResponse {
  customerId: string;
  cartId: string | null;
  version: number | null;
  itemCount: number;
  lineCount: number;
}

interface ChangedLineResponse extends SummaryResponse {
  line: { lineId: string; quantity: number; atMaximum: boolean } | null;
}

interface LineResponse {
  lineId: string;
  productId: string;
  sku: string;
  productName: string;
  skuName: string | null;
  thumbnailUrl: string | null;
  quantity: number;
  note: string | null;
  price: number;
  currency: string;
  lineTotal: number;
  priceWhenAdded: number;
  availableQuantity: number | null;
  flags: string[];
  blocked: boolean;
}

interface CartResponse extends SummaryResponse {
  status: string | null;
  stores: Array<{
    merchantId: string;
    storeId: string;
    storeName: string;
    flags: string[];
    blocked: boolean;
    currency: string | null;
    subtotal: number | null;
    lines: LineResponse[];
  }>;
  total: number | null;
  currency: string | null;
  checkoutBlocked: boolean;
  pricesDigest?: string | null;
  closedCart: { cartId: string; closedAt: string; itemCount: number } | null;
}

const toCount = (r: SummaryResponse): CartCount => ({ cartId: r.cartId ?? undefined, version: r.version ?? undefined, itemCount: r.itemCount });

const toCart = (r: CartResponse): Cart => ({
  ...toCount(r),
  status: r.status ?? undefined,
  lineCount: r.lineCount,
  stores: r.stores.map((s) => ({
    merchantId: s.merchantId,
    storeId: s.storeId,
    storeName: s.storeName,
    flags: s.flags,
    blocked: s.blocked,
    currency: s.currency ?? undefined,
    subtotal: s.subtotal ?? undefined,
    lines: s.lines.map((l) => ({
      ...l,
      skuName: l.skuName ?? undefined,
      thumbnailUrl: l.thumbnailUrl ?? undefined,
      note: l.note ?? undefined,
      availableQuantity: l.availableQuantity ?? undefined,
    })),
  })),
  total: r.total ?? undefined,
  currency: r.currency ?? undefined,
  checkoutBlocked: r.checkoutBlocked,
  pricesDigest: r.pricesDigest ?? undefined,
  closedCart: r.closedCart ? { closedAt: r.closedCart.closedAt, itemCount: r.closedCart.itemCount } : undefined,
});

/** `userChanged` is called when an answer shows that someone else is signed in by now. */
export function createCartAdapter(http: HttpClient, session: Observable<AuthState>, userChanged: () => void): CartPort {
  const { own, watched } = createOwnData(userChanged);
  const listeners = new Set<() => void>();
  // The newest known count, and whose it is.
  let known: { userId: string; answer: CountedAnswer } | undefined;
  let clock = 0;

  const signedInUser = () => {
    const state = session.get();
    return state.status === 'signedIn' ? state.user.userId : undefined;
  };
  const setKnown = (next: typeof known) => {
    known = next;
    listeners.forEach((l) => l());
  };

  /** Makes a call and takes the count from its answer. */
  const counted = <T extends SummaryResponse>(userId: string, call: () => Promise<T>): Promise<T> =>
    watched(async () => {
      const sentAt = ++clock;
      const answer = own(userId, await call());
      const next: CountedAnswer = { count: toCount(answer), sentAt, answeredAt: ++clock };
      if (signedInUser() !== userId) return answer;
      const newer = newerCount(known?.userId === userId ? known.answer : undefined, next);
      if (newer === 'next') setKnown({ userId, answer: next });
      else if (newer === 'unclear') void clearUp(userId);
      return answer;
    });

  const askSummary = (userId: string) => counted(userId, () => http.get<SummaryResponse>(`${ME}/summary`));

  /** Two calls overlapped and named different carts: one more call, sent after both, tells. Without its answer no number is shown. */
  const clearUp = async (userId: string) => {
    const doubtful = known;
    try {
      await askSummary(userId);
    } catch {
      if (known === doubtful) setKnown(undefined);
    }
  };

  let asking: { userId: string; answer: Promise<boolean> } | undefined;

  return {
    get: () => (known && known.userId === signedInUser() ? known.answer.count : undefined),
    subscribe(listener) {
      listeners.add(listener);
      const leave = session.subscribe(listener);
      return () => {
        listeners.delete(listener);
        leave();
      };
    },
    refreshCount() {
      const userId = signedInUser();
      if (!userId) return Promise.resolve(false);
      if (asking?.userId !== userId) {
        const mine = {
          userId,
          answer: askSummary(userId)
            .then(
              () => true,
              () => false,
            )
            .finally(() => {
              if (asking === mine) asking = undefined;
            }),
        };
        asking = mine;
      }
      return asking!.answer;
    },
    load: async (userId) => toCart(await counted(userId, () => http.get<CartResponse>(ME))),
    async add(userId, item, key) {
      const { line } = await counted(userId, () => http.post<ChangedLineResponse>(`${ME}/lines`, item, undefined, { expectedUser: userId, idempotencyKey: key }));
      return line ? { quantity: line.quantity, atMaximum: line.atMaximum } : undefined;
    },
    updateLine: async (userId, lineId, update) =>
      toCount(await counted(userId, () => http.put<ChangedLineResponse>(`${ME}/lines/${lineId}`, update, { expectedUser: userId }))),
    remove: async (userId, lineId) => toCount(await counted(userId, () => http.delete<SummaryResponse>(`${ME}/lines/${lineId}`, { expectedUser: userId }))),
    async clear(userId, cartId, version) {
      await counted(userId, () => http.post<SummaryResponse>(`${ME}/clear`, { cartId, version }, undefined, { expectedUser: userId }));
    },
  };
}
