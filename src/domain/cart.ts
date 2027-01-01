import type { AppError } from './errors';
import { SIGNED_IN_USER_CHANGED } from './customer';
import { LOW_STOCK } from './inventory';
import { formatMoney } from './money';

// The shopper's cart as cart-service answers it (ADR 0011 in oms-workspace; integration.md → REST — cart-service). Prices, totals
// and flags are the server's; here is only what they mean for the page.

export interface CartLine {
  lineId: string;
  productId: string;
  sku: string;
  productName: string;
  skuName?: string;
  thumbnailUrl?: string;
  quantity: number;
  /** The current one; the one from the time of adding when that is not known. */
  price: number;
  currency: string;
  lineTotal: number;
  priceWhenAdded: number;
  /** The shopper's own text for this item (BR-CRT-09). May hold personal data: never logged or stored. */
  note?: string;
  /** Only from 0 to 5 (BR-CAT-04). */
  availableQuantity?: number;
  flags: string[];
  blocked: boolean;
}

export interface CartStore {
  merchantId: string;
  storeId: string;
  storeName: string;
  flags: string[];
  blocked: boolean;
  /** Both missing when the lines have several currencies. */
  currency?: string;
  subtotal?: number;
  lines: CartLine[];
}

/** Which state of which cart, and how many pieces. No cart: neither id nor version. */
export interface CartCount {
  cartId?: string;
  version?: number;
  itemCount: number;
}

export interface Cart extends CartCount {
  /** CHECKING_OUT: an order is being placed from it, and it cannot change. Missing without a cart. */
  status?: string;
  lineCount: number;
  stores: CartStore[];
  /** Both missing for an empty cart and for several currencies. */
  total?: number;
  currency?: string;
  checkoutBlocked: boolean;
  /** Opaque: which prices and quantities this answer shows. The checkout sends it back (BR-CRT-08). Missing while a price is not usable. */
  pricesDigest?: string;
  /** The last cart was closed after 7 days without activity (BR-CRT-05). */
  closedCart?: { closedAt: string; itemCount: number };
}

/** What "Add to cart" sends. */
export interface CartItem {
  merchantId: string;
  storeId: string;
  productId: string;
  sku: string;
  quantity: number;
}

export interface AddedLine {
  quantity: number;
  /** The quantity is MAX_LINE_QUANTITY. */
  atMaximum: boolean;
}

/** BR-CRT-02. */
export const MAX_LINE_QUANTITY = 99;
/** BR-CRT-09, in Unicode characters as the server counts them. */
export const MAX_NOTE_LENGTH = 100;
/** BR-CRT-07. */
const MAX_LINES = 100;
const MAX_STORES = 10;

/**
 * Quantity to choose on the product page: 1 to MAX_LINE_QUANTITY. Stock caps it only when stock is low (≤ LOW_STOCK):
 * capping at a higher count would reveal it (decision 2026-10-27); the cart flags a larger shortfall.
 */
export function clampQuantity(wanted: number, available?: number): number {
  const capByStock = available !== undefined && available <= LOW_STOCK;
  const upper = capByStock ? Math.min(MAX_LINE_QUANTITY, Math.max(0, available)) : MAX_LINE_QUANTITY;
  if (upper === 0) return 0;
  return Math.max(1, Math.min(Math.floor(wanted), upper));
}

export function storeItemCount(store: CartStore): number {
  return store.lines.reduce((n, l) => n + l.quantity, 0);
}

// ---------------- flags (BR-CRT-03) ----------------

export interface CartIssue {
  text: string;
  blocking: boolean;
}

const UNKNOWN_FLAGS = new Set(['STORE_UNKNOWN', 'PRICE_UNKNOWN', 'STOCK_UNKNOWN']);

const NOT_TAKING_ORDERS = 'This shop is not taking orders';
const STORE_TEXT: Record<string, string> = {
  STORE_INACTIVE: NOT_TAKING_ORDERS,
  MERCHANT_SUSPENDED: NOT_TAKING_ORDERS,
  STORE_CLOSED: 'This shop is closed right now',
};

function shortStock(available: number | undefined): string {
  if (available === undefined || available > LOW_STOCK) return 'Not enough stock for this quantity';
  return available <= 0 ? 'Sold out' : `Only ${available} left`;
}

function lineText(line: CartLine, flag: string): string | undefined {
  switch (flag) {
    case 'PRODUCT_INACTIVE':
      return 'No longer available';
    case 'UNKNOWN_SKU': // also a new item without a stock record (BR-CAT-04)
    case 'NOT_ORDERABLE':
      return 'Not available';
    case 'CURRENCY_MISMATCH':
      return "Its price is not in the shop's currency";
    case 'PRICE_INVALID': // its stored price is broken: waiting does not help (BR-CRT-08)
      return 'Cannot be ordered, please remove it';
    case 'INSUFFICIENT_STOCK':
      return shortStock(line.availableQuantity);
    default:
      return undefined;
  }
}

/** The blocking texts, each once. The server's `blocked` decides: a flag this build does not know still blocks. */
function blockingIssues(blocked: boolean, texts: Array<string | undefined>): CartIssue[] {
  if (!blocked) return [];
  const known = [...new Set(texts.filter((t) => t !== undefined))];
  return (known.length > 0 ? known : ['Cannot be ordered right now']).map((text) => ({ text, blocking: true }));
}

export function storeIssues(store: CartStore): CartIssue[] {
  return blockingIssues(
    store.blocked,
    store.flags.map((f) => (Object.hasOwn(STORE_TEXT, f) ? STORE_TEXT[f] : undefined)),
  );
}

export function lineIssues(line: CartLine): CartIssue[] {
  const issues = blockingIssues(
    line.blocked,
    line.flags.map((f) => lineText(line, f)),
  );
  if (line.flags.includes('PRICE_CHANGED')) {
    // The server names no currency for the old price: with a currency problem on the line it may be another one than now.
    const was = line.flags.includes('CURRENCY_MISMATCH') ? '' : `: it was ${formatMoney(line.priceWhenAdded, line.currency)}`;
    issues.push({ text: `Price changed${was}`, blocking: false });
  }
  return issues;
}

/** A price, a stock or a shop could not be read: said once for the page, and nothing is blocked by it. */
export function hasUnknownFacts(cart: Cart): boolean {
  return cart.stores.some((s) => [...s.flags, ...s.lines.flatMap((l) => l.flags)].some((f) => UNKNOWN_FLAGS.has(f)));
}

// ---------------- which answer is newer ----------------

/** An answer with the moments its call was sent and answered, on one counter. */
export interface CountedAnswer {
  count: CartCount;
  sentAt: number;
  answeredAt: number;
}

const versionOf = (c: CartCount) => c.version ?? 0;

/**
 * Which of two answers tells the newer state? The version does for the same cart. Between two carts, or a cart and none, only
 * calls that did not overlap have an order; `unclear`: ask once more.
 */
export function newerCount(last: CountedAnswer | undefined, next: CountedAnswer): 'next' | 'last' | 'unclear' {
  if (!last) return 'next';
  if (last.count.cartId === next.count.cartId) return versionOf(next.count) >= versionOf(last.count) ? 'next' : 'last';
  return next.sentAt > last.answeredAt ? 'next' : 'unclear';
}

/** Does `shown` have the change that was answered with `saved`? */
export function hasReached(shown: CartCount, saved: CartCount): boolean {
  return shown.cartId !== saved.cartId || versionOf(shown) >= versionOf(saved);
}

export const countKey = (c: CartCount) => `${c.cartId ?? 'none'} ${versionOf(c)}`;

/**
 * Must the cart page load again, because the count tells of a newer cart than it shows? `tried`: the `countKey` it was last loaded
 * for by this rule; a second time would never end while the service is down.
 */
export function needsReload(shown: CartCount | undefined, count: CartCount | undefined, loading: boolean, tried: string | undefined): boolean {
  if (loading || !shown || !count || tried === countKey(count)) return false;
  return shown.cartId !== count.cartId || versionOf(count) > versionOf(shown);
}

export const isBeingOrdered = (cart: Cart) => cart.status === 'CHECKING_OUT';

// ---------------- changes of a line ----------------

/** What the shopper changed on a line and the cart shown does not have yet. `note`: as typed. */
export interface LineEdit {
  quantity?: number;
  note?: string;
}

/** One call for both, because the server always wants the quantity. Without `note` it keeps the one it has; an empty one removes it. */
export interface LineUpdate {
  quantity: number;
  note?: string;
}

/** An edit on its way to the server, until the cart shown has it. */
export interface LineChange extends LineEdit {
  removing?: boolean;
  /** The state all of it was answered with. */
  saved?: CartCount;
  /** The same for the quantity alone: the note is too long and has to wait. */
  savedQuantity?: CartCount;
}

const typedNote = (note: string) => note.trim();
export const noteLength = (note: string) => [...typedNote(note)].length;
export const isNoteTooLong = (note: string) => noteLength(note) > MAX_NOTE_LENGTH;

/** What of an edit can be sent: a note that is too long stays behind, and alone it gives nothing to send. */
export function sendable({ quantity, note }: LineEdit): LineEdit | undefined {
  const text = note === undefined || isNoteTooLong(note) ? undefined : typedNote(note);
  return quantity === undefined && text === undefined ? undefined : { quantity, note: text };
}

/** Did `sent` carry all of the edit? Not when the shopper went on typing meanwhile. */
function hasSent(edit: LineEdit, sent: LineUpdate): boolean {
  return (edit.quantity === undefined || edit.quantity === sent.quantity) && (edit.note === undefined || typedNote(edit.note) === sent.note);
}

/** The change after `sent` was answered with `state`. */
export function afterAnswer(change: LineChange, sent: LineUpdate, state: CartCount): LineChange {
  if (change.removing) return change;
  if (hasSent(change, sent)) return { ...change, saved: state };
  return change.quantity === sent.quantity ? { ...change, savedQuantity: state } : change;
}

/** What of a change the cart shown does not have yet; undefined: nothing. */
export function openPart(change: LineChange, shown: CartCount | undefined): LineChange | undefined {
  const reached = (state: CartCount | undefined) => shown !== undefined && state !== undefined && hasReached(shown, state);
  if (reached(change.saved)) return undefined;
  return reached(change.savedQuantity) ? { ...change, quantity: undefined } : change;
}

/** The changes "Check out" has to wait for. Not those of a line that has gone elsewhere: nobody could finish them any more. */
export function openChanges(changes: Record<string, LineChange>, shown: Cart | undefined): LineChange[] {
  const lines = new Set(shown?.stores.flatMap((s) => s.lines.map((l) => l.lineId)));
  return Object.entries(changes).flatMap(([lineId, c]) => (lines.has(lineId) ? (openPart(c, shown) ?? []) : []));
}

/** The text in the field. What was typed stays as it is once it is saved (a space at the end), until the cart has another note. */
export function noteInField(typed: string | undefined, isOpen: boolean, saved: string | undefined): string {
  return typed !== undefined && (isOpen || typedNote(typed) === (saved ?? '')) ? typed : (saved ?? '');
}

// ---------------- one press of "Add" counts once ----------------

/** An add that is not settled. The server counts its key once. */
export interface OpenAdd {
  key: string;
  userId: string;
  item: CartItem;
  /** Some try had no answer: it may have been added. */
  unknown: boolean;
}

/** Answers given after the key was looked at, or that this content always gets: the add is settled, nothing is on its way. */
const SETTLES_ADD = new Set(['ITEM_NOT_FOUND', 'CHECKOUT_IN_PROGRESS', 'CART_FULL', 'CART_STORES_FULL', 'IDEMPOTENCY_KEY_REUSED', 'VALIDATION_FAILED']);

const sameItem = (a: CartItem, b: CartItem) =>
  a.merchantId === b.merchantId && a.storeId === b.storeId && a.productId === b.productId && a.sku === b.sku && a.quantity === b.quantity;

/** The add to send: the open one when the same user presses for the same thing again, else a new one with a new key. */
export function nextAdd(open: OpenAdd | undefined, userId: string, item: CartItem, newKey: () => string): OpenAdd {
  if (open && open.userId === userId && sameItem(open.item, item)) return open;
  return { key: newKey(), userId, item, unknown: false };
}

/** What stays open after a failed try. Most refusals come before the key is looked at and say nothing about an earlier try. */
export function afterFailedAdd(add: OpenAdd, e: AppError): OpenAdd | undefined {
  if (e.code !== undefined && SETTLES_ADD.has(e.code)) return undefined;
  return { ...add, unknown: add.unknown || noAnswer(e) };
}

export function addedText(line: AddedLine | undefined): string {
  if (!line) return 'It was added before and has been removed since';
  return line.atMaximum ? `Your cart has ${MAX_LINE_QUANTITY} of this item, the most you can order` : 'Added to your cart';
}

// ---------------- failures ----------------

const noAnswer = (e: AppError) => e.outcomeUnknown || e.status === 0;
const sentence = (t: string) => t.replace(/([^.!?])$/, '$1.');
const serverText = (e: AppError) => [e.message, ...e.details].map(sentence).join(' ');

/** The text for a failed "Add". `open`: what `afterFailedAdd` gave. */
export function addError(e: AppError, open: OpenAdd | undefined): string {
  if (open?.unknown) return 'It is not known whether it was added. Press again: it counts once.';
  switch (e.code) {
    case SIGNED_IN_USER_CHANGED:
      return 'Someone else has signed in in this browser. Nothing was added.';
    case 'ITEM_NOT_FOUND':
      return 'The shop does not sell this item any more. Nothing was added.';
    case 'CHECKOUT_IN_PROGRESS':
      return 'Your last order is still being placed. Nothing was added. Try again in a moment.';
    case 'CART_FULL':
      return `Your cart has ${MAX_LINES} different items, the most it can hold. Remove one first.`;
    case 'CART_STORES_FULL':
      return `Your cart has items from ${MAX_STORES} shops, the most it can hold. Remove a shop's items first.`;
    case 'IDEMPOTENCY_KEY_REUSED':
      return 'It was not added. Press again.';
    case 'STORE_UNAVAILABLE':
      return "The shop's data cannot be read right now. Nothing was added. Try again in a moment.";
    default:
      return serverText(e);
  }
}

/** The text for a failed change of a line; the page loads the cart again. */
export function changeError(e: AppError): string {
  if (e.code === 'LINE_NOT_FOUND') return 'This item is no longer in your cart.';
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Nothing was changed.';
  if (e.code === 'CHECKOUT_IN_PROGRESS') return 'Your order is being placed. Nothing was changed.';
  if (noAnswer(e)) return 'It is not known whether your change was saved. Check the item below.';
  return serverText(e);
}

/** No answer: the call may have been carried out. */
export const isUnclear = noAnswer;

/** The text when the demo checkout could not empty the cart. `afterUnclear`: an earlier try may have emptied it. */
export function placeError(e: AppError, afterUnclear = false): string {
  if (e.code === 'CART_CHANGED') return 'Your cart changed meanwhile. Nothing was ordered: look at your cart again.';
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Nothing was ordered.';
  if (noAnswer(e) || afterUnclear) return 'It is not known whether the order was placed. Press again: that is safe.';
  return serverText(e);
}

export function cartLoadError(e: AppError): string {
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Reload the page.';
  return serverText(e);
}
