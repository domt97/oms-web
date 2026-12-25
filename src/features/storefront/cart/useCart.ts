import { useEffect, useRef, useState } from 'react';
import { changeError, countKey, hasReached, needsReload, type CartCount } from '../../../domain/cart';
import { toAppError } from '../../../domain/errors';
import { useAsync, useObservable } from '../../../shared/lib/async';
import { createLatestSender, type LatestSender } from '../../../shared/lib/latest';
import { useServices } from '../../../shared/lib/services';

/** After the last press of + or −. */
const QUANTITY_WAIT_MS = 400;

/** A change of a line, until the cart shown has it. */
interface LineChange {
  quantity?: number;
  removing?: boolean;
  /** The state it was answered with. */
  saved?: CartCount;
}

/** The cart of the page's user, kept up to date with this page's changes, other tabs and other devices (docs/architecture.md §6.6). */
export function useCart(userId: string) {
  const { cart, auth } = useServices();
  const { data: shown, error, loading, reload } = useAsync(() => cart.load(userId), [cart, userId]);
  const count = useObservable(cart);
  const tried = useRef<string>(undefined);
  useEffect(() => {
    if (!count || !needsReload(shown, count, loading, tried.current)) return;
    tried.current = countKey(count);
    reload();
  }, [shown, count, loading, reload]);

  const [changes, setChanges] = useState<Record<string, LineChange>>({});
  const [problem, setProblem] = useState<string>();
  const senders = useRef(new Map<string, LatestSender<number>>());
  const removing = useRef(new Set<string>());

  const set = (lineId: string, change: LineChange | undefined) =>
    setChanges(({ [lineId]: _, ...others }) => (change ? { ...others, [lineId]: change } : others));
  const failed = (lineId: string, e: unknown) => {
    set(lineId, undefined);
    setProblem(changeError(toAppError(e)));
    reload();
  };
  const senderOf = (lineId: string) => {
    let s = senders.current.get(lineId);
    if (!s) {
      s = createLatestSender<number, CartCount>({
        waitMs: QUANTITY_WAIT_MS,
        send: (quantity) => cart.setQuantity(userId, lineId, quantity),
        onDone: (saved) => setChanges((all) => (all[lineId] && !all[lineId].removing ? { ...all, [lineId]: { ...all[lineId], saved } } : all)),
        // The removal that waits for this call tells the outcome itself.
        onError: (e) => void (removing.current.has(lineId) || failed(lineId, e)),
      });
      senders.current.set(lineId, s);
    }
    return s;
  };

  const setQuantity = (lineId: string, quantity: number) => {
    setProblem(undefined);
    set(lineId, { quantity });
    senderOf(lineId).push(quantity);
  };
  const remove = async (lineId: string) => {
    if (removing.current.has(lineId)) return;
    removing.current.add(lineId);
    setProblem(undefined);
    set(lineId, { removing: true });
    const sender = senderOf(lineId);
    sender.drop();
    await sender.idle();
    try {
      set(lineId, { removing: true, saved: await cart.remove(userId, lineId) });
    } catch (e) {
      failed(lineId, e);
    } finally {
      removing.current.delete(lineId);
    }
  };

  // The session has ended: nothing waits for its return, and then prices and stock are read again.
  const signedIn = useObservable(auth).status === 'signedIn';
  const away = useRef(false);
  useEffect(() => {
    if (!signedIn) {
      away.current = true;
      senders.current.forEach((s) => s.drop());
      setChanges({});
    } else if (away.current) {
      away.current = false;
      setProblem(undefined);
      reload();
    }
  }, [signedIn, reload]);

  // Leaving the page sends what waits, but only as the user who pressed.
  useEffect(() => {
    const all = senders.current;
    return () => {
      const now = auth.get();
      const same = now.status === 'signedIn' && now.user.userId === userId;
      all.forEach((s) => (same ? s.flush() : s.drop()));
    };
  }, [auth, userId]);

  const isOpen = (c: LineChange) => !(shown && c.saved && hasReached(shown, c.saved));
  /** The shopper's own change while the cart shown does not have it yet. */
  const changeOf = (lineId: string) => {
    const c = changes[lineId];
    return c && isOpen(c) ? c : undefined;
  };
  return { shown, error, loading, reload, problem, changing: Object.values(changes).some(isOpen), changeOf, setQuantity, remove };
}
