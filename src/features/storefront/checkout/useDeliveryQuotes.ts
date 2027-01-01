import { useEffect, useReducer, useState } from 'react';
import type { CartStore } from '../../../domain/cart';
import type { DeliveryAddress } from '../../../domain/checkout';
import { useServices } from '../../../shared/lib/services';
import { createDeliveryQuotes } from './deliveryQuotes';

/** See `createDeliveryQuotes`. */
export function useDeliveryQuotes(address: DeliveryAddress | undefined, stores: CartStore[]) {
  const { checkout } = useServices();
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [quotes] = useState(() => createDeliveryQuotes({ fetch: (to, shops) => checkout.quotes(to, shops), onChange: changed, now: () => performance.now() }));
  useEffect(() => {
    return () => quotes.stop();
  }, [quotes]);
  return { ...quotes.of(address, stores), ask: () => quotes.ask(address, stores), askAgain: () => quotes.askAgain(address, stores) };
}
