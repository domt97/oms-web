import type { AppError } from '../../../domain/errors';
import { toAppError } from '../../../domain/errors';
import type { Inventory } from '../../../domain/inventory';
import { begin, isOpen, NO_ADJUSTMENT, settle, type StockAdjustment, type StockChange } from '../../../domain/stockAdjustment';
import type { InventoryPort, Observable } from '../../../ports';
import { movementLabel } from '../../../shared/lib/format';
import { newUuid } from '../../../shared/lib/uuid';

export interface StockTarget {
  merchantId: string;
  storeId: string;
  inventoryId: string;
  sku: string;
  productName: string;
}

export interface TargetAdjustment {
  target: StockTarget;
  state: StockAdjustment;
}

export type StockAnswer = { saved: Inventory; change: StockChange } | { error: AppError };

/**
 * The manual stock changes of the signed-in user, by inventory id. Kept above the pages, so a change without an answer keeps
 * its key while the seller moves around. In memory only: a page load or a sign-out forgets it (docs/architecture.md §6.4).
 */
export interface StockChanges extends Observable<ReadonlyMap<string, TargetAdjustment>> {
  /** True when saved. Does nothing while a call for this inventory runs. Never rejects: the state has the error. */
  send(target: StockTarget, change: StockChange): Promise<boolean>;
  /** Told about every answer, whichever page or form sent the change. */
  onAnswer(listener: (inventoryId: string, answer: StockAnswer) => void): () => void;
}

export function createStockChanges(inventory: Pick<InventoryPort, 'adjust'>, newKey: () => string = () => newUuid()): StockChanges {
  let all: ReadonlyMap<string, TargetAdjustment> = new Map();
  const watchers = new Set<() => void>();
  const listeners = new Set<(inventoryId: string, answer: StockAnswer) => void>();

  const stateOf = (id: string) => all.get(id)?.state ?? NO_ADJUSTMENT;
  const set = (target: StockTarget, state: StockAdjustment) => {
    all = new Map(all).set(target.inventoryId, { target, state });
    watchers.forEach((w) => w());
  };

  return {
    get: () => all,
    subscribe(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    onAnswer(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async send(target, input) {
      const id = target.inventoryId;
      const sending = begin(stateOf(id), input, newKey);
      if (!sending) return false;
      const { key, change } = sending;
      set(target, sending); // before the request goes out
      const answered = (answer: StockAnswer) => {
        set(target, settle(stateOf(id), key, 'error' in answer ? answer.error : undefined));
        listeners.forEach((l) => l(id, answer));
      };
      let saved: Inventory;
      try {
        saved = await inventory.adjust(target.merchantId, target.storeId, id, change, key);
      } catch (e) {
        answered({ error: toAppError(e) });
        return false;
      }
      answered({ saved, change });
      return true;
    },
  };
}

/** E.g. "Receive 10". */
export const describeChange = (c: StockChange): string => `${movementLabel(c.type)} ${c.quantity}`;

/** What to ask before something that forgets the open changes; undefined when there is none. */
export function leaveQuestion(all: ReadonlyMap<string, TargetAdjustment>): string | undefined {
  const open = [...all.values()].flatMap(({ target, state }) => (isOpen(state) ? [`${describeChange(state.change)} · ${target.productName} (${target.sku})`] : []));
  if (open.length === 0) return undefined;
  return `No answer yet for:\n${open.join('\n')}\n\nIf you go on, it cannot be sent again safely: check the stock history before you enter it again. Go on?`;
}
