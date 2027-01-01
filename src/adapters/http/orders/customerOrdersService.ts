import type { CustomerOrder } from '../../../domain/customerOrder';
import type { CustomerOrderPort } from '../../../ports';
import type { HttpClient } from '../client';
import { createOwnData } from '../ownData';

// order-service: the signed-in customer's own orders (oms-workspace, integration.md → REST — order-service, the customer's orders).
const MINE = '/v1/order/me/orders';
const PAGE_SIZE = 10;

/** Mirrors order-service `CustomerOrderResponse`. */
export interface CustomerOrderResponse {
  id: string;
  customerId: string;
  orderNumber: string;
  checkoutId: string;
  merchantId: string;
  storeId: string;
  storeName: string | null;
  status: CustomerOrder['status'];
  reason: string | null;
  placedAt: string;
  acceptDueAt: string | null;
  acceptedAt: string | null;
  promisedReadyAt: string | null;
  cancelledAt: string | null;
  canCancel: boolean;
  currency: string;
  itemsTotal: number;
  deliveryFee: number | null;
  total: number | null;
  lines: Array<{ sku: string; productName: string; skuName: string | null; quantity: number; unitPrice: number; lineTotal: number; note: string | null }>;
  /** Left out in the list. */
  delivery?: {
    recipientName: string;
    phone: string;
    line1: string | null;
    line2: string | null;
    ward: string | null;
    district: string | null;
    city: string | null;
    postalCode: string | null;
    country: string | null;
  };
}

interface PageResponse {
  customerId: string;
  orders: CustomerOrderResponse[];
  nextCursor: string | null;
  serverTime: string;
}

function toOrder(o: CustomerOrderResponse): CustomerOrder {
  const d = o.delivery;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    merchantId: o.merchantId,
    storeId: o.storeId,
    storeName: o.storeName ?? undefined,
    status: o.status,
    reason: o.reason ?? undefined,
    placedAt: o.placedAt,
    acceptDueAt: o.acceptDueAt ?? undefined,
    acceptedAt: o.acceptedAt ?? undefined,
    promisedReadyAt: o.promisedReadyAt ?? undefined,
    cancelledAt: o.cancelledAt ?? undefined,
    canCancel: o.canCancel,
    currency: o.currency,
    itemsTotal: o.itemsTotal,
    deliveryFee: o.deliveryFee ?? undefined,
    total: o.total ?? undefined,
    lines: o.lines.map((l) => ({ ...l, skuName: l.skuName ?? undefined, note: l.note ?? undefined })),
    delivery: d && {
      recipientName: d.recipientName,
      phone: d.phone,
      address: [d.line1, d.line2, d.ward, d.district, d.city, d.postalCode, d.country].filter((t): t is string => !!t),
    },
  };
}

/** `userChanged` is called when an answer shows that someone else is signed in by now. */
export function createCustomerOrderAdapter(http: HttpClient, userChanged: () => void): CustomerOrderPort {
  const { own, watched } = createOwnData(userChanged);
  const one = (userId: string, call: () => Promise<CustomerOrderResponse>) => watched(async () => toOrder(own(userId, await call())));
  const path = (orderId: string) => `${MINE}/${encodeURIComponent(orderId)}`;
  return {
    list: (userId, after) =>
      watched(async () => {
        const p = own(userId, await http.get<PageResponse>(MINE, { pageSize: PAGE_SIZE, after }));
        return { items: p.orders.map(toOrder), next: p.nextCursor ?? undefined };
      }),
    get: (userId, orderId) => one(userId, () => http.get<CustomerOrderResponse>(path(orderId))),
    cancel: (userId, orderId) => one(userId, () => http.post<CustomerOrderResponse>(`${path(orderId)}/cancel`, undefined, undefined, { expectedUser: userId })),
  };
}
