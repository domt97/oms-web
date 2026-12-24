import { AppError } from './errors';
import type { StockMovementType } from './inventory';

// One manual stock change counts once (BR-INV-12). The server counts a key once, so what matters here is when a new key may
// be taken: only after an answer that settles the old one. One state per inventory.

/** The API's limits. */
export const MAX_NOTE = 255;
export const MAX_QUANTITY = Number.MAX_SAFE_INTEGER;

export interface StockChange {
  type: StockMovementType;
  quantity: number;
  reason?: string;
}

export type StockAdjustment =
  /** The next change takes a new key. `failed`: the last one was not saved, because its key had already made another change. */
  | { phase: 'idle'; failed?: { change: StockChange; error: AppError } }
  /** `again`: an earlier try of this same change had no answer. */
  | { phase: 'sending'; key: string; change: StockChange; again: boolean }
  /** Nobody knows whether `change` was saved: it can only be sent again, as it is. */
  | { phase: 'unanswered'; key: string; change: StockChange; error: AppError }
  /** `change` was not saved. The form is open and the key is kept, also for edited content. */
  | { phase: 'refused'; key: string; change: StockChange; error: AppError };

export const NO_ADJUSTMENT: StockAdjustment = { phase: 'idle' };

/** The state to send in, or undefined while a call runs. An unanswered change goes out as it was, whatever `change` says. */
export function begin(state: StockAdjustment, change: StockChange, newKey: () => string): Extract<StockAdjustment, { phase: 'sending' }> | undefined {
  switch (state.phase) {
    case 'sending':
      return undefined;
    case 'unanswered':
      return { phase: 'sending', key: state.key, change: state.change, again: true };
    case 'refused':
      return { phase: 'sending', key: state.key, change, again: false };
    case 'idle':
      return { phase: 'sending', key: newKey(), change, again: false };
  }
}

const noAnswer = (e: AppError) => e.outcomeUnknown || e.status === 0;
const keyReused = (e: AppError) => e.code === 'IDEMPOTENCY_KEY_REUSED';

/** The state after an answer (`error` undefined = saved). An answer to another key than the current one changes nothing. */
export function settle(state: StockAdjustment, key: string, error?: AppError): StockAdjustment {
  if (state.phase !== 'sending' || state.key !== key) return state;
  if (!error) return NO_ADJUSTMENT;
  if (keyReused(error)) return { phase: 'idle', failed: { change: state.change, error: adjustmentError(error, false) } };
  const open = noAnswer(error) || (state.again && !provesFirstNotSaved(error));
  return { phase: open ? 'unanswered' : 'refused', key, change: state.change, error: adjustmentError(error, open) };
}

/**
 * Does this answer to a repeat show that the first try was not saved? The service looks at the key before the stock, and a
 * 400 depends on the content only. A 401, 403, 404, 429 or AUTH_UNAVAILABLE comes before the key is looked at.
 */
function provesFirstNotSaved(e: AppError): boolean {
  return e.code === 'INSUFFICIENT_STOCK' || e.status === 400;
}

const SEND_AGAIN = 'Send it again: the same change counts once.';

/** What the seller reads. `open`: it is still not known whether the change was saved, so nothing may say that it was not. */
export function adjustmentError(e: AppError, open: boolean): AppError {
  const say = (message: string) => new AppError(e.status, message, [], { code: e.code, outcomeUnknown: e.outcomeUnknown, requestId: e.requestId });
  if (keyReused(e)) return say('An earlier change was saved; this one was not. Check the history, then submit it again if you still need it.');
  if (e.code === 'INSUFFICIENT_STOCK') return say('Not enough available stock. Nothing was changed.');
  if (e.code === 'STOCK_BUSY') return say(`The stock is busy. ${SEND_AGAIN}`);
  if (open && !noAnswer(e)) return say(`The server did not take this try (${e.status}), and the one before had no answer. ${SEND_AGAIN}`);
  return e;
}

/** A change that was not saved, to correct and submit again. */
export function notSaved(state: StockAdjustment): { change: StockChange; error: AppError } | undefined {
  if (state.phase === 'refused') return state;
  return state.phase === 'idle' ? state.failed : undefined;
}

/** Leaving now would forget the key: a change is on its way, or nobody knows whether it was saved. */
export function isOpen(state: StockAdjustment): state is Extract<StockAdjustment, { phase: 'sending' | 'unanswered' }> {
  return state.phase === 'sending' || state.phase === 'unanswered';
}
