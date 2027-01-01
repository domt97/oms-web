import { SIGNED_IN_USER_CHANGED } from './customer';
import { AppError } from './errors';

// The customer's own orders as order-service answers them (integration.md in oms-workspace → REST — order-service, the customer's orders).
// Notes and delivery details are personal data: shown, never logged or stored.

/** BR-ORD-06. The server may send one this build does not know. */
export type CustomerOrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'READY' | 'DELIVERING' | 'DELIVERED' | 'COMPLETED' | 'DELIVERY_FAILED' | 'REJECTED' | 'CANCELLED';

export interface CustomerOrderLine {
  sku: string;
  productName: string;
  skuName?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  note?: string;
}

export interface OrderDelivery {
  recipientName: string;
  phone: string;
  /** Street to country, without the empty ones. */
  address: string[];
}

export interface CustomerOrder {
  id: string;
  orderNumber: string;
  merchantId: string;
  storeId: string;
  /** Missing on an order from before it was kept. */
  storeName?: string;
  status: CustomerOrderStatus;
  /** Why it was rejected or cancelled. */
  reason?: string;
  placedAt: string;
  /** The shop answers before this; missing while the stock is being confirmed. */
  acceptDueAt?: string;
  acceptedAt?: string;
  promisedReadyAt?: string;
  cancelledAt?: string;
  canCancel: boolean;
  currency: string;
  itemsTotal: number;
  deliveryFee?: number;
  total?: number;
  lines: CustomerOrderLine[];
  /** Only on an order read by itself. */
  delivery?: OrderDelivery;
}

// ---------------- what the customer reads ----------------

export interface OrderBadge {
  label: string;
  tone?: 'ok' | 'warn' | 'danger';
}

const BADGE: Record<CustomerOrderStatus, OrderBadge> = {
  PLACED: { label: 'Waiting for the shop', tone: 'warn' },
  ACCEPTED: { label: 'Accepted', tone: 'ok' },
  PREPARING: { label: 'Being prepared', tone: 'ok' },
  READY: { label: 'Ready', tone: 'ok' },
  DELIVERING: { label: 'On its way', tone: 'ok' },
  DELIVERED: { label: 'Delivered', tone: 'ok' },
  COMPLETED: { label: 'Delivered', tone: 'ok' },
  DELIVERY_FAILED: { label: 'Not delivered', tone: 'danger' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled' },
};

/** A status this build does not know is shown as its raw code. */
export const orderBadge = (status: string): OrderBadge => (Object.hasOwn(BADGE, status) ? BADGE[status as CustomerOrderStatus] : { label: status });

const REASON: Record<string, string> = {
  OUT_OF_STOCK: 'The shop ran out of an item.',
  TOO_BUSY: 'The shop is too busy right now.',
  STORE_CLOSING: 'The shop is closing.',
  OTHER: 'The shop could not take this order.',
  ACCEPT_TIMEOUT: 'The shop did not answer in time.',
  STOCK_NOT_CONFIRMED: 'The items are no longer reserved, so this order was cancelled.',
  CUSTOMER_CANCELLED: 'You cancelled this order.',
};

/** Why an order did not work out (BR-ORD-16, BR-ORD-17); undefined for one that goes on. */
export function endedText({ status, reason }: Pick<CustomerOrder, 'status' | 'reason'>): string | undefined {
  if (status !== 'REJECTED' && status !== 'CANCELLED') return undefined;
  if (reason !== undefined && Object.hasOwn(REASON, reason)) return REASON[reason];
  return status === 'REJECTED' ? 'The shop could not take this order.' : 'This order was cancelled.';
}

const NOT_READY_YET: ReadonlySet<string> = new Set(['ACCEPTED', 'PREPARING']);

/** BR-FUL-02: the promised time, while it still tells something. */
export const readyBy = (o: CustomerOrder): string | undefined => (NOT_READY_YET.has(o.status) ? o.promisedReadyAt : undefined);

export interface OrderStep {
  label: string;
  /** Missing when the server does not tell it. */
  at?: string;
}

/** What has happened to the order, oldest first. */
export function orderSteps(o: CustomerOrder): OrderStep[] {
  const steps: OrderStep[] = [{ label: 'Placed', at: o.placedAt }];
  if (o.acceptedAt) steps.push({ label: 'Accepted by the shop', at: o.acceptedAt });
  if (o.status === 'CANCELLED') steps.push({ label: 'Cancelled', at: o.cancelledAt });
  else if (o.status !== 'PLACED' && o.status !== 'ACCEPTED') steps.push({ label: orderBadge(o.status).label });
  return steps;
}

// ---------------- reading again while the shop decides ----------------

/** How often, and for how long after the page was opened or shown again. The shop has 5 minutes once the stock is confirmed. */
const WATCH_MS = 15_000;
const WATCH_FOR_MS = 10 * 60_000;

/** How long to wait before reading again; undefined: nothing is open, or it was watched long enough. */
export function watchOrdersMs(orders: Array<Pick<CustomerOrder, 'status'>>, watchedForMs: number): number | undefined {
  return watchedForMs < WATCH_FOR_MS && orders.some((o) => o.status === 'PLACED') ? WATCH_MS : undefined;
}

export interface OrderList {
  items: CustomerOrder[];
  /** Where the older ones start; missing: these are all. */
  next?: string;
}

/**
 * The newest page read again, on top of the older ones shown. Orders never move: they change, and new ones come first. Without an order
 * in common there may be a gap in between, so the list starts anew.
 */
export function withNewest(shown: OrderList | undefined, newest: OrderList): OrderList {
  const read = new Set(newest.items.map((o) => o.id));
  const older = shown?.items.filter((o) => !read.has(o.id)) ?? [];
  return !shown || older.length === shown.items.length ? newest : { items: [...newest.items, ...older], next: shown.next };
}

/** The page after `after`; dropped when the list shown goes on somewhere else by now. */
export function withOlder(shown: OrderList | undefined, after: string, older: OrderList): OrderList | undefined {
  if (shown?.next !== after) return shown;
  const has = new Set(shown.items.map((o) => o.id));
  return { items: [...shown.items, ...older.items.filter((o) => !has.has(o.id))], next: older.next };
}

// ---------------- cancel (BR-ORD-09) ----------------

export interface CancelResult {
  order: CustomerOrder;
  /** What to tell the customer. */
  text: string;
  cancelled: boolean;
}

const TOO_LATE = 'Too late to cancel: the shop has accepted your order.';
const ALREADY_REJECTED = 'This order had already been rejected.';

function cancelResult(order: CustomerOrder): CancelResult {
  if (order.status === 'CANCELLED') return { order, cancelled: true, text: endedText(order)! };
  return { order, cancelled: false, text: order.status === 'REJECTED' ? ALREADY_REJECTED : TOO_LATE };
}

/**
 * Sends the cancel. After a refusal or without a clear answer the order itself says what became of it. Rejects when it still waits or
 * cannot be read; sending again is always safe (order-service answers 200 again).
 */
export async function cancelOrder(send: () => Promise<CustomerOrder>, read: () => Promise<CustomerOrder>): Promise<CancelResult> {
  try {
    return cancelResult(await send());
  } catch (e) {
    if (!(e instanceof AppError) || e.code === SIGNED_IN_USER_CHANGED || !(e.status === 409 || e.outcomeUnknown)) throw e;
    const now = await read().catch(() => undefined);
    if (now && now.status !== 'PLACED') return cancelResult(now);
    const refused = e.code === 'ORDER_ACCEPTED' ? TOO_LATE : e.code === 'ORDER_REJECTED' ? ALREADY_REJECTED : undefined;
    throw new AppError(e.status, refused ?? 'It is not known whether your order was cancelled. Press again: that is safe.', [], { code: e.code, outcomeUnknown: e.outcomeUnknown, requestId: e.requestId });
  }
}

/** The text for a failed read or cancel. */
export function customerOrderError(e: AppError): string {
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Nothing was changed. Reload the page.';
  return e.message;
}
