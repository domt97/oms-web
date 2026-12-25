import type { Cart } from './cart';

export type PaymentMethod = 'COD' | 'ONLINE';
export type OrderStatus = 'PLACED';

export interface DeliveryDetails {
  recipient: string;
  phone: string;
  address: string;
  note?: string;
}

/** Orders stored before the server cart have more fields; these are the ones that are read. */
export interface OrderLine {
  productId: string;
  sku: string;
  productName: string;
  skuName?: string | null;
  quantity: number;
  price: number;
  currency: string;
}

/** A demo order, kept in this browser: without who receives it and where. */
export interface Order {
  id: string;
  checkoutId: string;
  customerId: string;
  merchantId: string;
  storeId: string;
  storeName: string;
  lines: OrderLine[];
  total?: number;
  /** Missing on older ones: VND. */
  currency?: string;
  payment: PaymentMethod;
  status: OrderStatus;
  createdAt: string;
}

export interface CheckoutRequest {
  customerId: string;
  /** As the shopper sees it. */
  cart: Cart;
  delivery: DeliveryDetails;
  payment: PaymentMethod;
}

/** BR-ORD-01: a checkout becomes one order per store. Ids come from the caller so this stays pure. */
export function splitIntoOrders(req: CheckoutRequest, ids: { checkoutId: string; newId: () => string; now: string }): Order[] {
  return req.cart.stores.map((s) => ({
    id: ids.newId(),
    checkoutId: ids.checkoutId,
    customerId: req.customerId,
    merchantId: s.merchantId,
    storeId: s.storeId,
    storeName: s.storeName,
    lines: s.lines.map(({ productId, sku, productName, skuName, quantity, price, currency }) => ({ productId, sku, productName, skuName, quantity, price, currency })),
    total: s.subtotal,
    currency: s.currency,
    payment: req.payment,
    status: 'PLACED',
    createdAt: ids.now,
  }));
}
