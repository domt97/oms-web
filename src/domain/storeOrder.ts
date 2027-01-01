import { AppError } from './errors';

// An order as its store sees it (order-service). No customer or delivery data (BR-ORD-17), except what the customer writes in an item's note (BR-CRT-09).

export type StoreOrderList = 'PLACED' | 'ACCEPTED' | 'REJECTED';
export type StaffRejectReason = 'OUT_OF_STOCK' | 'TOO_BUSY' | 'STORE_CLOSING' | 'OTHER';
export type StoreOrderRejectReason = StaffRejectReason | 'ACCEPT_TIMEOUT';

export interface StoreOrderLine {
  sku: string;
  productName: string;
  skuName?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** What the customer wrote for this item (BR-CRT-09). Free text, may hold personal data: shown as plain text, never logged or stored. */
  note?: string;
}

/** BR-ORD-06, as far as a store sees it. The server may send one this build does not know. */
export type StoreOrderStatus = StoreOrderList | 'CANCELLED' | 'PREPARING' | 'READY' | 'DELIVERING' | 'DELIVERED' | 'COMPLETED' | 'DELIVERY_FAILED';

export interface StoreOrder {
  id: string;
  orderNumber: string;
  status: StoreOrderStatus;
  placedAt?: string;
  /** Accept before this; missing on an auto-accepted order. */
  acceptDueAt?: string;
  acceptedAt?: string;
  promisedReadyAt?: string;
  rejectReason?: StoreOrderRejectReason;
  currency: string;
  itemsTotal: number;
  lines: StoreOrderLine[];
}

/** BR-ORD-17: what staff may choose. ACCEPT_TIMEOUT is set by the server only. */
export const STAFF_REJECT_REASONS: StaffRejectReason[] = ['OUT_OF_STOCK', 'TOO_BUSY', 'STORE_CLOSING', 'OTHER'];

const REASON_LABEL: Record<StoreOrderRejectReason, string> = {
  OUT_OF_STOCK: 'Out of stock',
  TOO_BUSY: 'Too busy',
  STORE_CLOSING: 'Store is closing',
  OTHER: 'Other reason',
  ACCEPT_TIMEOUT: 'Not answered in time',
};

/** A reason this build does not know is shown as its raw code. */
export function rejectReasonLabel(reason: string): string {
  return Object.hasOwn(REASON_LABEL, reason) ? REASON_LABEL[reason as StoreOrderRejectReason] : reason;
}

/** Without a tone the badge is grey. */
export interface StatusBadge {
  label: string;
  tone?: 'ok' | 'warn' | 'danger';
}

const STATUS: Record<StoreOrderStatus, StatusBadge> = {
  PLACED: { label: 'Waiting', tone: 'warn' },
  ACCEPTED: { label: 'Accepted', tone: 'ok' },
  PREPARING: { label: 'Preparing', tone: 'ok' },
  READY: { label: 'Ready', tone: 'ok' },
  DELIVERING: { label: 'On the way', tone: 'ok' },
  DELIVERED: { label: 'Delivered', tone: 'ok' },
  COMPLETED: { label: 'Completed', tone: 'ok' },
  DELIVERY_FAILED: { label: 'Delivery failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
};

/** A rejected order shows why. A status this build does not know is shown as its raw code, never as rejected. */
export function statusBadge({ status, rejectReason }: Pick<StoreOrder, 'status' | 'rejectReason'>): StatusBadge {
  if (status === 'REJECTED' && rejectReason) return { label: rejectReasonLabel(rejectReason), tone: 'danger' };
  return Object.hasOwn(STATUS, status) ? STATUS[status] : { label: status };
}

/** Accepted by the store, however far the order has come since. A cancelled order is reported as cancelled, accepted before or not. */
const ACCEPTED_SINCE: ReadonlySet<StoreOrderStatus> = new Set(['ACCEPTED', 'PREPARING', 'READY', 'DELIVERING', 'DELIVERED', 'COMPLETED', 'DELIVERY_FAILED']);

/**
 * Whole seconds left to accept, by the server's clock: its time in the answer plus how long ago the call was sent. The
 * browser's own time of day is never used, it may be wrong. Undefined without a readable deadline.
 */
export function secondsLeft(acceptDueAt: string | undefined, serverTime: string, elapsedMs: number): number | undefined {
  const left = Date.parse(acceptDueAt ?? '') - Date.parse(serverTime) - Math.max(0, elapsedMs);
  return Number.isNaN(left) ? undefined : Math.max(0, Math.ceil(left / 1000));
}

export function countdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export type Decision = { action: 'accept' } | { action: 'reject'; reason: StaffRejectReason };

export interface DecisionResult {
  order: StoreOrder;
  /** True when the order is now what the user asked for; false when someone (or the deadline) was first. */
  asAsked: boolean;
}

function asAsked(decision: Decision, order: StoreOrder): boolean {
  return decision.action === 'accept' ? ACCEPTED_SINCE.has(order.status) : order.status === 'REJECTED' && order.rejectReason === decision.reason;
}

/**
 * Sends a decision. After a refusal (409) or without a clear answer the order itself says what became of it. Rejects
 * when it is still waiting or cannot be read; sending again is always safe (order-service answers 200 again).
 */
export async function decideOrder(decision: Decision, send: () => Promise<StoreOrder>, read: () => Promise<StoreOrder>): Promise<DecisionResult> {
  try {
    const order = await send();
    return { order, asAsked: asAsked(decision, order) };
  } catch (e) {
    if (!(e instanceof AppError) || !(e.status === 409 || e.outcomeUnknown)) throw e;
    const now = await read().catch(() => undefined);
    if (now && now.status !== 'PLACED') return { order: now, asAsked: asAsked(decision, now) };
    throw new AppError(e.status, stillOpen(e), [], { code: e.code, outcomeUnknown: e.outcomeUnknown, requestId: e.requestId });
  }
}

function stillOpen(e: AppError): string {
  if (e.status !== 409) return `No clear answer from the server${e.requestId ? ` (request ${e.requestId})` : ''}. You can safely try again.`;
  if (e.code === 'ACCEPT_WINDOW_CLOSED') return 'Too late: the time to accept is over. The order is rejected automatically.';
  if (e.code === 'ORDER_ACCEPTED') return 'This order is already accepted.';
  if (e.code === 'ORDER_REJECTED') return 'This order is already rejected.';
  return 'This order can no longer be accepted or rejected.';
}

/** Something is wrong with the order, or it is not what was asked for. */
export function needsAttention({ order, asAsked: ours }: DecisionResult): boolean {
  return !ours || order.status === 'DELIVERY_FAILED';
}

export function decisionText({ order, asAsked: ours }: DecisionResult): string {
  const already = ours ? '' : 'already ';
  if (ACCEPTED_SINCE.has(order.status)) return `Order ${order.orderNumber} is ${already}accepted${order.status === 'ACCEPTED' ? '' : `. It is now: ${statusBadge(order).label}`}.`;
  if (order.status === 'CANCELLED') return `Order ${order.orderNumber} was cancelled.`;
  if (order.status !== 'REJECTED') return `Order ${order.orderNumber} can no longer be accepted or rejected (status ${order.status}).`;
  if (order.rejectReason === 'ACCEPT_TIMEOUT') return `Order ${order.orderNumber} was rejected automatically: nobody answered in time.`;
  return `Order ${order.orderNumber} is ${already}rejected${order.rejectReason ? `: ${rejectReasonLabel(order.rejectReason).toLowerCase()}` : ''}.`;
}

/** What the page remembers about one decision, until the user hides it: how it ended, or why it failed. */
export interface DecisionNote {
  order: StoreOrder;
  decision: Decision;
  result?: DecisionResult;
  error?: AppError;
}

const RESULTS_KEPT = 5;

/** One note per order, newest first. Old results make room; a failure never does. */
export function withNote(notes: DecisionNote[], note: DecisionNote): DecisionNote[] {
  let results = 0;
  return [note, ...notes.filter((n) => n.order.id !== note.order.id)].filter((n) => n.error || ++results <= RESULTS_KEPT);
}

/**
 * A failed decision whose order is no longer waiting: the order says how it ended. Undefined = still not known (cannot be
 * read, or waiting after all): the note stays, and is tried again with the next list.
 */
export async function resolveNote(note: DecisionNote, read: () => Promise<StoreOrder>): Promise<DecisionNote | undefined> {
  const now = await read().catch(() => undefined);
  if (!now || now.status === 'PLACED') return undefined;
  return { order: now, decision: note.decision, result: { order: now, asAsked: asAsked(note.decision, now) } };
}

export function failureTitle({ order, decision, error }: DecisionNote): string {
  return error?.outcomeUnknown ? `Order ${order.orderNumber}: not clear what happened` : `Could not ${decision.action} order ${order.orderNumber}`;
}

/** order-service answers 404 to a user without access to the store, also while new access has not reached it yet. */
export function storeOrdersError(e: AppError): AppError {
  if (!e.isNotFound) return e;
  return new AppError(404, 'You have no access to the orders of this store. If you got access just now, or the merchant is new, it can take a minute.');
}
