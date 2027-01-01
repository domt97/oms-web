import { useEffect, useRef, useState } from 'react';
import {
  afterAnswer,
  changeError,
  countKey,
  isBeingOrdered,
  isNoteTooLong,
  needsReload,
  noteInField,
  openChanges,
  openPart,
  sendable,
  type CartCount,
  type CartLine,
  type LineChange,
  type LineEdit,
  type LineUpdate,
} from '../../../domain/cart';
import { toAppError } from '../../../domain/errors';
import { useAsync, useObservable } from '../../../shared/lib/async';
import { createLatestSender, type LatestSender } from '../../../shared/lib/latest';
import { useServices } from '../../../shared/lib/services';

/** After the last press of + or −. */
const QUANTITY_WAIT_MS = 400;
/** After the last key in a note; leaving the field does not wait. */
const NOTE_WAIT_MS = 1000;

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
  const [problem, setProblem] = useState<{ text: string; code?: string }>();
  const senders = useRef(new Map<string, LatestSender<LineEdit & { shownQuantity: number }>>());
  const newest = useRef(shown);
  newest.current = shown;
  const removing = useRef(new Set<string>());

  const set = (lineId: string, change: LineChange | undefined) =>
    setChanges(({ [lineId]: _, ...others }) => (change ? { ...others, [lineId]: change } : others));
  const failed = (lineId: string, e: unknown) => {
    set(lineId, undefined);
    const error = toAppError(e);
    setProblem({ text: changeError(error), code: error.code });
    reload();
  };
  const senderOf = (lineId: string) => {
    let s = senders.current.get(lineId);
    if (!s) {
      s = createLatestSender<LineEdit & { shownQuantity: number }, { sent: LineUpdate; state: CartCount }>({
        waitMs: QUANTITY_WAIT_MS,
        send: async ({ quantity, note, shownQuantity }) => {
          // A note goes out with the quantity shown now: the cart may have loaded a newer one since the last key.
          const line = newest.current?.stores.flatMap((st) => st.lines).find((l) => l.lineId === lineId);
          const sent: LineUpdate = { quantity: quantity ?? line?.quantity ?? shownQuantity, note };
          return { sent, state: await cart.updateLine(userId, lineId, sent) };
        },
        onDone: ({ sent, state }) => setChanges((all) => (all[lineId] ? { ...all, [lineId]: afterAnswer(all[lineId], sent, state) } : all)),
        // The removal that waits for this call tells the outcome itself.
        onError: (e) => void (removing.current.has(lineId) || failed(lineId, e)),
      });
      senders.current.set(lineId, s);
    }
    return s;
  };

  /** Together with what is not saved yet: a call that fails may have been the only one with the other half. */
  const edit = (line: CartLine, more: LineEdit, waitMs: number) => {
    setProblem(undefined);
    const open = changeOf(line.lineId);
    const next: LineEdit = { quantity: open?.quantity, note: open?.note, ...more };
    set(line.lineId, next);
    const update = sendable(next);
    if (update) senderOf(line.lineId).push({ ...update, shownQuantity: line.quantity }, waitMs);
    else senderOf(line.lineId).drop();
  };
  const setQuantity = (line: CartLine, quantity: number) => edit(line, { quantity }, QUANTITY_WAIT_MS);
  const setNote = (line: CartLine, note: string) => edit(line, { note }, NOTE_WAIT_MS);
  const saveNow = (lineId: string) => senders.current.get(lineId)?.flush();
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

  // "Your order is being placed" is told by the cart itself while that is so, and is over afterwards.
  useEffect(() => {
    if (shown && !isBeingOrdered(shown)) setProblem((p) => (p?.code === 'CHECKOUT_IN_PROGRESS' ? undefined : p));
  }, [shown]);

  /** The shopper's own change while the cart shown does not have it yet. */
  const changeOf = (lineId: string) => {
    const c = changes[lineId];
    return c && openPart(c, shown);
  };
  const noteOf = (line: CartLine) => noteInField(changes[line.lineId]?.note, changeOf(line.lineId) !== undefined, line.note);
  const open = openChanges(changes, shown);
  return {
    shown,
    error,
    loading,
    reload,
    problem: shown && isBeingOrdered(shown) && problem?.code === 'CHECKOUT_IN_PROGRESS' ? undefined : problem?.text,
    changing: open.length > 0,
    noteTooLong: open.some((c) => c.note !== undefined && isNoteTooLong(c.note)),
    changeOf,
    noteOf,
    setQuantity,
    setNote,
    saveNow,
    remove,
  };
}
