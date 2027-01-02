import { whatBecame, type Checkout, type CheckoutKey, type PlaceFailure } from './checkout';

// The steps of the checkout page. `askedAt` and `failedAt` are of one clock that only goes forward; `at` and `seenAt` are the time of day, which also
// counts while the computer sleeps.

/** A try without a clear answer. */
export interface LostTry extends CheckoutKey {
  failedAt: number;
}

export type Stage =
  /** Reads what there is to order. `decided`: the outcome this page has waited for. `round`: a new one reads everything again, the fees too. `refusalIsOld`: this page has told something newer. */
  | { step: 'open'; round: number; decided?: Checkout; notice?: string; refusalIsOld?: boolean }
  /** Follows a checkout. `sent`: perhaps there is none. `earlier`: another request's delivery data count. `seenAt`: when it was known to be being placed. */
  | { step: 'waiting'; round: number; sent?: LostTry; earlier: boolean; seenAt?: number }
  /** `isNew`: placed a moment ago. Else it can be days old, and the shop has decided. */
  | { step: 'placed'; round: number; checkout: Checkout; earlier: boolean; isNew: boolean };

/** What the server told when it was asked for the newest checkout. */
export interface NewestRead {
  newest?: Checkout;
  askedAt: number;
  at: number;
}

const NO_ORDER_FOUND = 'We found no order so far. You can order again: it counts once.';

/** Seen being placed at most this long ago, an order is new: the shop has 5 minutes to answer (BR-ORD-08). */
const NEW_MS = 60_000;

/** An order that was new when the result came stays new for these 5 minutes, less the one before. `shownAt` and `now`: the time of day. */
export const isStillNew = (shownAt: number, now: number) => now >= shownAt && now - shownAt <= 4 * NEW_MS;

const openAgain = (s: Stage, why: { decided?: Checkout; notice?: string }): Stage => ({ step: 'open', round: s.round + 1, ...why, ...(why.notice !== undefined && { refusalIsOld: true }) });

/** The button in the form: reads everything again, and what the page has told stays told. */
export const readAgain = (s: Stage): Stage => ({ step: 'open', round: s.round + 1, ...(s.step === 'open' && s.refusalIsOld && { refusalIsOld: true }) });

const afterDecision = (s: Stage, checkout: Checkout, { earlier, isNew }: { earlier: boolean; isNew: boolean }): Stage =>
  checkout.status === 'PLACED' ? { step: 'placed', round: s.round, checkout, earlier, isNew } : openAgain(s, { decided: checkout });

/** `at`: the time of day of the answer. */
export const afterPlacing = (s: Stage, started: Checkout, at: number): Stage =>
  started.status === 'PLACING'
    ? { step: 'waiting', round: s.round, earlier: started.repeated, seenAt: at }
    : afterDecision(s, started, { earlier: started.repeated, isNew: !started.repeated });

/** Undefined: the form stays, with `failure.text`. */
export function afterFailedPlacing(s: Stage, failure: PlaceFailure, sent: LostTry): Stage | undefined {
  if (failure.then === 'follow') return { step: 'waiting', round: s.round, earlier: true };
  if (failure.then === 'findOut') return { step: 'waiting', round: s.round, sent, earlier: true };
  return failure.reloadCart ? openAgain(s, { notice: failure.text }) : undefined;
}

const became = ({ newest, askedAt }: NewestRead, sent: LostTry | undefined) => whatBecame(newest, sent && { ...sent, askedAfterMs: askedAt - sent.failedAt });

export const isStillOpen = (read: NewestRead, sent: LostTry | undefined) => became(read, sent) === 'wait';

/** Also from the first step: the page opened while another tab or device was ordering. */
export function afterRead(s: Stage, read: NewestRead, { sent, earlier, seenAt }: { sent?: LostTry; earlier: boolean; seenAt?: number }): Stage {
  const outcome = became(read, sent);
  if (s.step === 'placed' || outcome === 'wait') return s;
  if (outcome === 'nothing') return openAgain(s, { notice: NO_ORDER_FOUND });
  const waited = seenAt === undefined ? undefined : read.at - seenAt;
  return afterDecision(s, read.newest!, { earlier, isNew: waited !== undefined && waited >= 0 && waited <= NEW_MS });
}
