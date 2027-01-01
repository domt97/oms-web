import type { Checkout } from '../../../domain/checkout';
import type { CheckoutPort } from '../../../ports';
import type { HttpClient } from '../client';
import { createOwnData } from '../ownData';

// The real checkout: cart-service starts it, order-service gives the delivery fees (oms-workspace, integration.md → The checkout).
const CHECKOUT = '/v1/cart/me/checkout';
const QUOTES = '/v1/order/me/delivery-quotes';

/** Mirrors cart-service `CheckoutResponse`. */
interface CheckoutResponse {
  customerId: string;
  cartId: string | null;
  version: number | null;
  status: Checkout['status'] | null;
  orders: Array<{ orderId: string; merchantId: string; storeId: string; orderNumber: string }>;
  reasons: Array<{ storeId?: string; sku?: string; code: string; deliveryFee?: { amount: number; currency: string } }>;
  /** Only in the answer of the POST. */
  repeated?: boolean;
}

/** Mirrors order-service `DeliveryQuotesResponse`; it names no customer. */
interface QuotesResponse {
  quotes: Array<{ storeId: string; quoteId?: string; fee?: number; currency?: string; code?: string }>;
}

function toCheckout(r: CheckoutResponse): Checkout | undefined {
  if (r.cartId === null || r.version === null || r.status === null) return undefined;
  return {
    cartId: r.cartId,
    version: r.version,
    status: r.status,
    orders: r.orders.map(({ orderId, storeId, orderNumber }) => ({ orderId, storeId, orderNumber })),
    reasons: r.reasons,
    repeated: r.repeated ?? false,
  };
}

/** `userChanged` is called when an answer shows that someone else is signed in by now. */
export function createCheckoutAdapter(http: HttpClient, userChanged: () => void): CheckoutPort {
  const { own, watched } = createOwnData(userChanged);
  return {
    async quotes(address, stores) {
      const body = { address, stores: stores.map(({ merchantId, storeId }) => ({ merchantId, storeId })) };
      return (await http.post<QuotesResponse>(QUOTES, body, undefined, { savesNothing: true })).quotes;
    },
    // The body is checked whole by the server: only what it knows is sent.
    place: (userId, { cartId, version, pricesDigest, delivery, quotes }) =>
      watched(async () => toCheckout(own(userId, await http.post<CheckoutResponse>(CHECKOUT, { cartId, version, pricesDigest, delivery, quotes }, undefined, { expectedUser: userId })))!),
    newest: (userId) => watched(async () => toCheckout(own(userId, await http.get<CheckoutResponse>(CHECKOUT)))),
  };
}
