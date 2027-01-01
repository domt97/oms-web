import type { CartStore } from '../../../domain/cart';
import { quotesKey, type DeliveryAddress, type DeliveryQuote } from '../../../domain/checkout';
import { toAppError, type AppError } from '../../../domain/errors';
import { createLatestSender } from '../../../shared/lib/latest';
import type { Timers } from '../../../shared/lib/poller';

export interface Fees {
  quotes?: DeliveryQuote[];
  error?: AppError;
  loading: boolean;
  /** Long enough on the page to have been read: an order must not take a fee that came while the button was being pressed (BR-PRC-03). */
  isRead: () => boolean;
}

const READ_MS = 500;

/**
 * The delivery fees for the address of the form. `ask` asks when it is complete and not asked yet, one call at a time; `of` gives only
 * fees of exactly this address and these shops.
 */
export function createDeliveryQuotes(options: { fetch: (address: DeliveryAddress, stores: CartStore[]) => Promise<DeliveryQuote[]>; onChange: () => void; now: () => number; timers?: Timers }) {
  let asked: string | undefined;
  let answer: { key: string; quotes?: DeliveryQuote[]; error?: AppError; at: number } | undefined;
  const sender = createLatestSender<{ key: string; address: DeliveryAddress; stores: CartStore[] }, { key: string; quotes: DeliveryQuote[] } | { key: string; error: AppError }>({
    waitMs: 0,
    send: async ({ key, address, stores }) => {
      try {
        return { key, quotes: await options.fetch(address, stores) };
      } catch (e) {
        return { key, error: toAppError(e) };
      }
    },
    onDone: (result) => {
      answer = { ...result, at: options.now() };
      options.onChange();
    },
    onError: () => {},
    timers: options.timers,
  });
  const askAgain = (address: DeliveryAddress | undefined, stores: CartStore[]) => {
    if (!address) return;
    const key = quotesKey(address, stores);
    asked = key;
    answer = undefined;
    sender.push({ key, address, stores });
    options.onChange();
  };
  return {
    ask(address: DeliveryAddress | undefined, stores: CartStore[]) {
      if (address && asked !== quotesKey(address, stores)) askAgain(address, stores);
    },
    askAgain,
    of(address: DeliveryAddress | undefined, stores: CartStore[]): Fees {
      const key = address && quotesKey(address, stores);
      const mine = key !== undefined && answer?.key === key ? answer : undefined;
      return { quotes: mine?.quotes, error: mine?.error, loading: key !== undefined && asked === key && !mine, isRead: () => mine !== undefined && options.now() - mine.at >= READ_MS };
    },
    /** What waits is not sent any more, and can be asked again. */
    stop() {
      sender.drop();
      if (!answer) asked = undefined;
    },
  };
}
