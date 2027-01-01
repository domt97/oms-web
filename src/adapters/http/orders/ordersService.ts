import type { StoreOrder } from '../../../domain/storeOrder';
import type { StoreOrderPort } from '../../../ports';
import type { HttpClient } from '../client';

// order-service, port 8068 (behind oms-gateway at /v1/order).
const orders = (merchantId: string, storeId: string) => `/v1/order/merchants/${encodeURIComponent(merchantId)}/stores/${encodeURIComponent(storeId)}/orders`;
const PAGE_SIZE = 50; // the most the endpoint gives

/** Mirrors order-service `StoreOrderResponse`. */
export interface StoreOrderResponse {
  id: string;
  orderNumber: string;
  status: StoreOrder['status'];
  placedAt?: string | null;
  confirmedAt?: string | null;
  acceptDueAt?: string | null;
  acceptedAt?: string | null;
  promisedReadyAt?: string | null;
  rejectReason?: StoreOrder['rejectReason'] | null;
  currency: string;
  itemsTotal: number;
  deliveryFee?: number | null;
  lines: Array<{ sku: string; productName: string; skuName?: string | null; quantity: number; unitPrice: number; lineTotal: number; note?: string | null }>;
}

interface StoreOrderPageResponse {
  items: StoreOrderResponse[];
  nextCursor?: string | null;
  serverTime: string;
}

export function toStoreOrder(o: StoreOrderResponse): StoreOrder {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    placedAt: o.placedAt ?? undefined,
    acceptDueAt: o.acceptDueAt ?? undefined,
    acceptedAt: o.acceptedAt ?? undefined,
    promisedReadyAt: o.promisedReadyAt ?? undefined,
    rejectReason: o.rejectReason ?? undefined,
    currency: o.currency,
    itemsTotal: o.itemsTotal,
    lines: o.lines.map((l) => ({ sku: l.sku, productName: l.productName, skuName: l.skuName ?? undefined, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, note: l.note ?? undefined })),
  };
}

export function createStoreOrderAdapter(http: HttpClient): StoreOrderPort {
  return {
    list: async (merchantId, storeId, list, after) => {
      const p = await http.get<StoreOrderPageResponse>(orders(merchantId, storeId), { status: list, pageSize: PAGE_SIZE, after });
      return { items: p.items.map(toStoreOrder), next: p.nextCursor ?? undefined, serverTime: p.serverTime };
    },
    get: async (merchantId, storeId, orderId) => toStoreOrder(await http.get<StoreOrderResponse>(`${orders(merchantId, storeId)}/${encodeURIComponent(orderId)}`)),
    accept: async (merchantId, storeId, orderId) =>
      toStoreOrder(await http.post<StoreOrderResponse>(`${orders(merchantId, storeId)}/${encodeURIComponent(orderId)}/accept`)),
    reject: async (merchantId, storeId, orderId, reason) =>
      toStoreOrder(await http.post<StoreOrderResponse>(`${orders(merchantId, storeId)}/${encodeURIComponent(orderId)}/reject`, { reason })),
  };
}
