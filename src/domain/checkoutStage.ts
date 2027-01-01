import { whatBecame, type Checkout, type CheckoutKey, type PlaceFailure } from './checkout';

// The steps of the checkout page. Times are of one clock that only goes forward.

/** A try without a clear answer. */
export interface LostTry extends CheckoutKey {
  failedAt: number;
}

export type Stage =
  /** Reads what there is to order. `decided`: the outcome this page has waited for. `round`: a new one reads everything again, the fees too. */
  | { step: 'open'; round: number; decided?: Checkout; notice?: string }
  /** Follows a checkout. `sent`: perhaps there is none. `earlier`: another request's delivery data count. */
  | { step: 'waiting'; round: number; sent?: LostTry; earlier: boolean }
  | { step: 'placed'; round: number; checkout: Checkout; earlier: boolean };

/** What the server told when it was asked for the newest checkout. */
export interface NewestRead {
  newest?: Checkout;
  askedAt: number;
}

const NO_ORDER_FOUND = 'We found no order so far. You can order again: it counts once.';

const openAgain = (s: Stage, why: { decided?: Checkout; notice?: string }): Stage => ({ step: 'open', round: s.round + 1, ...why });

const afterDecision = (s: Stage, checkout: Checkout, earlier: boolean): Stage =>
  checkout.status === 'PLACED' ? { step: 'placed', round: s.round, checkout, earlier } : openAgain(s, { decided: checkout });

export const afterPlacing = (s: Stage, started: Checkout): Stage =>
  started.status === 'PLACING' ? { step: 'waiting', round: s.round, earlier: started.repeated } : afterDecision(s, started, started.repeated);

/** Undefined: the form stays, with `failure.text`. */
export function afterFailedPlacing(s: Stage, failure: PlaceFailure, sent: LostTry): Stage | undefined {
  if (failure.then === 'follow') return { step: 'waiting', round: s.round, earlier: true };
  if (failure.then === 'findOut') return { step: 'waiting', round: s.round, sent, earlier: true };
  return failure.reloadCart ? openAgain(s, { notice: failure.text }) : undefined;
}

const became = ({ newest, askedAt }: NewestRead, sent: LostTry | undefined) => whatBecame(newest, sent && { ...sent, askedAfterMs: askedAt - sent.failedAt });

export const isStillOpen = (read: NewestRead, sent: LostTry | undefined) => became(read, sent) === 'wait';

/** Also from the first step: the page opened while another tab or device was ordering. */
export function afterRead(s: Stage, read: NewestRead, { sent, earlier }: { sent?: LostTry; earlier: boolean }): Stage {
  const outcome = became(read, sent);
  if (s.step === 'placed' || outcome === 'wait') return s;
  return outcome === 'nothing' ? openAgain(s, { notice: NO_ORDER_FOUND }) : afterDecision(s, read.newest!, earlier);
}
