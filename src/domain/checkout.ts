import { isBeingOrdered, type Cart, type CartCount, type CartStore } from './cart';
import { nameProblem, parsePhone, phoneProblem, SIGNED_IN_USER_CHANGED } from './customer';
import type { AppError } from './errors';
import { formatMoney } from './money';

// The real checkout (ADR 0007 and 0011 in oms-workspace; integration.md → The checkout). Who receives an order and where is personal data:
// kept in the page while it is open, never stored, logged or put in a URL.

// ---------------- where it goes (BR-ORD-15) ----------------

/** As typed. */
export interface DeliveryForm {
  recipientName: string;
  phone: string;
  line1: string;
  line2: string;
  ward: string;
  /** One of PROVINCES. */
  city: string;
  postalCode: string;
}

export interface DeliveryAddress {
  line1: string;
  line2?: string;
  ward?: string;
  city: string;
  country: string;
  postalCode?: string;
}

export interface Delivery {
  address: DeliveryAddress;
  recipientName: string;
  phone: string;
}

/** The services need one; the shops deliver in this one only for now (BR-MER-01). */
const COUNTRY = 'VN';

const ADDRESS_RULES = {
  line1: { max: 255, missing: 'Enter the house number and street.' },
  line2: { max: 255 },
  ward: { max: 100 },
  city: { max: 100, missing: 'Choose the province or city.' },
  postalCode: { max: 20 },
} satisfies Partial<Record<keyof DeliveryForm, { max: number; missing?: string }>>;

/** Counted in code points, as the services do; they refuse a NUL and half of a surrogate pair. */
function textProblem(typed: string, { max, missing }: { max: number; missing?: string }): string | undefined {
  const text = typed.trim();
  if (!text) return missing;
  if ([...text].length > max) return `Use at most ${max} characters.`;
  return /\p{Surrogate}/u.test(text) || text.includes('\u0000') ? 'This has a character that cannot be sent.' : undefined;
}

export type DeliveryProblems = Partial<Record<keyof DeliveryForm, string>>;

function addressProblems(form: DeliveryForm): DeliveryProblems {
  const problems: DeliveryProblems = {};
  for (const [field, rule] of Object.entries(ADDRESS_RULES) as Array<[keyof typeof ADDRESS_RULES, { max: number; missing?: string }]>) {
    const problem = textProblem(form[field], rule);
    if (problem) problems[field] = problem;
  }
  return problems;
}

export function deliveryProblems(form: DeliveryForm): DeliveryProblems {
  const problems = addressProblems(form);
  const name = nameProblem(form.recipientName);
  const phone = phoneProblem(form.phone);
  return { ...problems, ...(name && { recipientName: name }), ...(phone && { phone }) };
}

/** What the fee depends on; undefined until it is complete. */
export function addressOf(form: DeliveryForm): DeliveryAddress | undefined {
  if (Object.keys(addressProblems(form)).length > 0) return undefined;
  const given = (text: string) => text.trim() || undefined;
  return { line1: form.line1.trim(), line2: given(form.line2), ward: given(form.ward), city: form.city.trim(), country: COUNTRY, postalCode: given(form.postalCode) };
}

export function deliveryOf(form: DeliveryForm): Delivery | undefined {
  const address = addressOf(form);
  const phone = parsePhone(form.phone);
  if (!address || !phone || nameProblem(form.recipientName)) return undefined;
  return { address, recipientName: form.recipientName.trim(), phone };
}

// ---------------- the delivery fee of each shop (BR-PRC-03) ----------------

export interface DeliveryQuote {
  storeId: string;
  quoteId?: string;
  fee?: number;
  currency?: string;
  /** Instead of a fee: DELIVERY_UNAVAILABLE (final for this address) or STORE_UNAVAILABLE (ask again). */
  code?: string;
}

/** What the fees belong to: an answer for another address is not shown. */
export const quotesKey = (address: DeliveryAddress, stores: Array<Pick<CartStore, 'storeId'>>): string => JSON.stringify([address, stores.map((s) => s.storeId)]);

export type FeeState = { show: 'fee'; fee: number; currency: string } | { show: 'unavailable' } | { show: 'retry' };

export function feeOf(quote: DeliveryQuote | undefined): FeeState {
  if (quote?.quoteId !== undefined && quote.fee !== undefined && quote.currency !== undefined) return { show: 'fee', fee: quote.fee, currency: quote.currency };
  return quote?.code === 'DELIVERY_UNAVAILABLE' ? { show: 'unavailable' } : { show: 'retry' };
}

/** What a checkout sends: undefined until every shop has a fee. */
export function quoteIds(cart: Cart, quotes: DeliveryQuote[] | undefined): Array<{ storeId: string; quoteId: string }> | undefined {
  const ids = cart.stores.flatMap(({ storeId }) => {
    const quote = quotes?.find((q) => q.storeId === storeId);
    return feeOf(quote).show === 'fee' ? [{ storeId, quoteId: quote!.quoteId! }] : [];
  });
  return ids.length > 0 && ids.length === cart.stores.length ? ids : undefined;
}

/** Items and every fee; undefined while one is missing or the currencies differ. */
export function totalWithFees(cart: Cart, quotes: DeliveryQuote[] | undefined): number | undefined {
  if (cart.total === undefined || !quoteIds(cart, quotes)) return undefined;
  const fees = cart.stores.map((s) => quotes!.find((q) => q.storeId === s.storeId)!);
  return fees.every((q) => q.currency === cart.currency) ? fees.reduce((sum, q) => sum + q.fee!, cart.total) : undefined;
}

// ---------------- the checkout on the server ----------------

/** Which state of which cart was sent. */
export interface CheckoutKey {
  cartId: string;
  version: number;
}

export interface CheckoutReason {
  storeId?: string;
  sku?: string;
  code: string;
  /** The fee now, with DELIVERY_FEE_CHANGED. */
  deliveryFee?: { amount: number; currency: string };
}

export interface Checkout extends CheckoutKey {
  status: 'PLACING' | 'PLACED' | 'REJECTED';
  orders: Array<{ orderId: string; storeId: string; orderNumber: string }>;
  reasons: CheckoutReason[];
  /** An earlier request had started it: that one's delivery data count. */
  repeated: boolean;
}

export interface CheckoutStart extends CheckoutKey {
  /** As the cart gave it: says which prices were shown (BR-CRT-08). */
  pricesDigest?: string;
  delivery: Delivery;
  quotes: Array<{ storeId: string; quoteId: string }>;
}

export const sameCheckout = (a: CheckoutKey, b: CheckoutKey) => a.cartId === b.cartId && a.version === b.version;

/** `waiting`: an order is being placed. `empty`: nothing to order and nothing to tell. */
export type CheckoutView = 'waiting' | 'placed' | 'rejected' | 'form' | 'empty';

/**
 * What the page shows from the newest checkout and the cart, read in this order: the other way round an outcome between the two reads would
 * be missed. The server keeps a decided checkout for 30 days: last week's order must not hide a new cart, and a refusal counts only while
 * nothing was changed since (giving the cart back adds 1 to its version). `followed`: this page has waited for that outcome. `triedAgain`: a later try of this page
 * has something newer to tell than the last refusal.
 */
export function checkoutView(newest: Checkout | undefined, cart: Cart, { followed = false, triedAgain = false } = {}): CheckoutView {
  if (newest?.status === 'PLACING' || isBeingOrdered(cart)) return 'waiting';
  const empty = cart.stores.length === 0;
  if (newest?.status === 'PLACED' && (followed || empty)) return 'placed';
  if (empty) return 'empty';
  return !triedAgain && newest?.status === 'REJECTED' && (followed || (cart.cartId === newest.cartId && cart.version === newest.version + 1)) ? 'rejected' : 'form';
}

/**
 * A lost request may still be running: cart-service asks the other services for up to 2 s before it writes anything, and may wait for its
 * database. Until then "no checkout" is no answer.
 */
const MAY_STILL_RUN_MS = 10_000;

/**
 * What the newest checkout tells a page that waits. `sent`: a try without a clear answer, and how long after it the server was asked.
 * `nothing`: no order was found for it, so it can be sent again. Without `sent` the page follows a checkout that exists, and the newest is the one that counts.
 */
export function whatBecame(newest: Checkout | undefined, sent: (CheckoutKey & { askedAfterMs: number }) | undefined): 'wait' | 'decided' | 'nothing' {
  if (newest?.status === 'PLACING') return 'wait';
  if (newest && (!sent || sameCheckout(newest, sent))) return 'decided';
  return sent && sent.askedAfterMs >= MAY_STILL_RUN_MS ? 'nothing' : 'wait';
}

/** How long to wait before asking again: most are decided within seconds. */
export function watchCheckoutMs(watchedForMs: number): number {
  return watchedForMs < 10_000 ? 2_000 : watchedForMs < 2 * 60_000 ? 5_000 : 15_000;
}

/** What to do after a try that failed. */
export type PlaceFailure =
  /** A checkout of this customer exists already: show that one. */
  | { then: 'follow' }
  /** Nobody knows: ask the server before anything can be changed or sent. */
  | { then: 'findOut' }
  /** Nothing was ordered. `reloadCart`: what is shown is not what would be ordered. */
  | { then: 'tell'; text: string; reloadCart: boolean };

const tell = (text: string, reloadCart = false): PlaceFailure => ({ then: 'tell', text, reloadCart });
const CHECK_ALL = 'Your order could not be placed. Please check your details and your cart.';

/** `pricesShown`: the page had a current price for every item. */
export function placeFailure(e: AppError, { pricesShown = true } = {}): PlaceFailure {
  switch (e.code) {
    case 'CHECKOUT_CONTENT_CHANGED':
    case 'CHECKOUT_IN_PROGRESS':
      return { then: 'follow' };
    case 'CART_CHANGED':
      return tell('Your cart changed meanwhile. Nothing was ordered: check it here, then order again.', true);
    case 'CHECKOUT_BLOCKED':
      return tell('Some items cannot be ordered right now. Nothing was ordered.', true);
    case 'PRICES_CHANGED':
      return tell(`${pricesShown ? 'A price changed.' : 'Some prices could not be checked before.'} Nothing was ordered: check the ${pricesShown ? 'new ' : ''}total, then order again.`, true);
    case 'PRICE_UNKNOWN':
      return tell('The prices cannot be checked right now. Nothing was ordered. Try again in a moment.', true);
    case 'CHECKOUT_NOT_OPEN':
      return tell('Ordering is not open yet. Nothing was ordered.');
    case SIGNED_IN_USER_CHANGED:
      return tell('Someone else has signed in in this browser. Nothing was ordered. Reload the page.');
    case 'CSRF_INVALID':
      return tell('The page is out of date. Nothing was ordered. Reload it and try again.');
    case 'AUTH_UNAVAILABLE':
      return tell('The service is busy. Nothing was ordered. Try again in a moment.');
  }
  if (e.status === 401) return tell('You were not signed in any more. Nothing was ordered. Try again.');
  return e.status >= 400 && e.status < 500 ? tell(CHECK_ALL) : { then: 'findOut' };
}

/** Why there are no fees. */
export function quotesError(e: AppError): string {
  if (e.code === 'CHECKOUT_NOT_OPEN') return 'Ordering is not open yet, so there is no delivery fee.';
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Reload the page.';
  if (e.code === 'VALIDATION_FAILED') return 'The delivery fee could not be calculated. Please check the address.';
  return 'The delivery fee could not be calculated right now. Try again in a moment.';
}

// ---------------- why nothing was ordered ----------------

const NOT_TAKING_ORDERS = 'This shop was not taking orders.';
const NOT_AVAILABLE = 'Not available. Please remove it.';
const NOT_FINISHED = 'We could not finish your order. Please try again.';
const REASON: Record<string, string> = {
  STORE_CLOSED: 'This shop was closed.',
  STORE_INACTIVE: NOT_TAKING_ORDERS,
  MERCHANT_SUSPENDED: NOT_TAKING_ORDERS,
  DAILY_CAP_REACHED: 'This shop had reached its daily limit.',
  INSUFFICIENT_STOCK: 'Not enough stock for this quantity.',
  PRODUCT_INACTIVE: 'No longer available. Please remove it.',
  UNKNOWN_SKU: NOT_AVAILABLE,
  NOT_ORDERABLE: NOT_AVAILABLE,
  CURRENCY_MISMATCH: 'Cannot be ordered. Please remove it.',
  DELIVERY_UNAVAILABLE: 'This shop cannot deliver to this address.',
  STORE_UNAVAILABLE: NOT_FINISHED,
  RESERVE_TIMEOUT: NOT_FINISHED,
  RESERVE_FAILED: NOT_FINISHED,
  STALE: NOT_FINISHED,
  EXPIRED: NOT_FINISHED,
};

function reasonText({ code, deliveryFee }: CheckoutReason): string {
  if (code === 'DELIVERY_FEE_CHANGED')
    return deliveryFee ? `The delivery fee is now ${formatMoney(deliveryFee.amount, deliveryFee.currency)}. Please check and order again.` : 'The delivery fee has changed. Please check and order again.';
  return Object.hasOwn(REASON, code) ? REASON[code] : CHECK_ALL;
}

/** The reasons of a refused checkout, each once, with the shop and the item when the cart still has them. */
export function rejectionTexts(checkout: Checkout, cart: Cart): string[] {
  const texts = checkout.reasons.map((r) => {
    const store = cart.stores.find((s) => s.storeId === r.storeId);
    const line = store?.lines.find((l) => l.sku === r.sku);
    const where = [store?.storeName, line && (line.skuName ? `${line.productName} (${line.skuName})` : line.productName)].filter(Boolean).join(', ');
    return where ? `${where}: ${reasonText(r)}` : reasonText(r);
  });
  return texts.length > 0 ? [...new Set(texts)] : [CHECK_ALL];
}

/** Has the cart the state a checkout can send? */
export const checkoutKeyOf = ({ cartId, version }: CartCount): CheckoutKey | undefined => (cartId === undefined || version === undefined ? undefined : { cartId, version });
