import { useEffect, useState, type FormEvent } from 'react';
import { isStockOut, STOCK_IN_TYPES, STOCK_OUT_TYPES, stockLabel, stockLevel, type Inventory, type StockMovementType } from '../../../domain/inventory';
import { MAX_NOTE, MAX_QUANTITY, NO_ADJUSTMENT, notSaved, type StockChange } from '../../../domain/stockAdjustment';
import { useObservable } from '../../../shared/lib/async';
import { MOVEMENT_LABEL } from '../../../shared/lib/format';
import { MinusIcon, PlusIcon } from '../../../shared/ui/icons';
import { Button, Card, ErrorBox, Field, Input, Notice } from '../../../shared/ui/ui';
import { useStockChanges } from '../membership';
import { describeChange } from './stockChanges';

interface Fields {
  type: StockMovementType;
  quantity: string;
  reason: string;
}
const EMPTY: Fields = { type: 'RECEIVE', quantity: '', reason: '' };
const toFields = (c: StockChange): Fields => ({ type: c.type, quantity: String(c.quantity), reason: c.reason ?? '' });

interface Props {
  inventory: Inventory;
  optionName: string;
  productName: string;
  merchantId: string;
  storeId: string;
}

export function AdjustForm({ inventory, optionName, productName, merchantId, storeId }: Props) {
  const changes = useStockChanges();
  const state = useObservable(changes).get(inventory.id)?.state ?? NO_ADJUSTMENT;
  const [typed, setTyped] = useState<Fields>(EMPTY);
  // What was not saved comes back to be corrected, also in a form opened after it was sent.
  const failed = notSaved(state);
  const failedChange = failed?.change;
  useEffect(() => {
    if (failedChange) setTyped(toFields(failedChange));
  }, [failedChange]);
  const sending = state.phase === 'sending';
  const { type, quantity, reason } = sending ? toFields(state.change) : typed;
  const edit = (part: Partial<Fields>) => setTyped((t) => ({ ...t, ...part }));

  const send = async (change: StockChange) => {
    if (await changes.send({ merchantId, storeId, inventoryId: inventory.id, sku: inventory.sku, productName }, change)) {
      setTyped({ ...EMPTY, type: change.type });
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send({ type, quantity: Number(quantity), reason: reason.trim() || undefined });
  };

  const title = `Change stock of ${optionName}`;
  // Until the change is settled no other one can go out for this option: it would need a new key, and both might count.
  if (state.phase === 'unanswered' || (sending && state.again)) {
    return (
      <Card title={title}>
        <div className="stack">
          <Notice tone="warn">
            <strong>No answer yet for: {describeChange(state.change)}</strong>
            {state.change.reason && <div>Note: {state.change.reason}</div>}
          </Notice>
          {state.phase === 'unanswered' && <ErrorBox error={state.error} />}
          <Button variant="primary" size="lg" className="btn-block" loading={sending} onClick={() => void send(state.change)}>
            Send again
          </Button>
          <p className="small muted">The same change counts only once.</p>
        </div>
      </Card>
    );
  }

  const out = isStockOut(type);
  const amount = Number(quantity) || 0;
  const step = (by: number) => edit({ quantity: String(Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(amount) + by))) });
  return (
    <Card title={title}>
      <form className="stack st-adjust" onSubmit={onSubmit}>
        <div className="st-direction" role="group" aria-label="Add or take out">
          {[STOCK_IN_TYPES, STOCK_OUT_TYPES].map((types) => (
            <button key={types[0]} type="button" aria-pressed={types.includes(type)} disabled={sending} onClick={() => types.includes(type) || edit({ type: types === STOCK_IN_TYPES ? 'RECEIVE' : 'DAMAGE' })}>
              {types === STOCK_IN_TYPES ? 'Add' : 'Take out'}
            </button>
          ))}
        </div>
        <div className="row" role="group" aria-label="Why">
          {(out ? STOCK_OUT_TYPES : STOCK_IN_TYPES).map((t) => (
            <button key={t} type="button" className="pill choice" aria-pressed={t === type} disabled={sending} onClick={() => edit({ type: t })}>
              {MOVEMENT_LABEL[t]}
            </button>
          ))}
        </div>
        <div className="field">
          <span>
            <label htmlFor="stock-quantity">Quantity</label> {out && <span className="hint" id="stock-quantity-max">· max {inventory.availableQuantity}</span>}
          </span>
          <div className="st-quantity">
            <button type="button" aria-label="One less" disabled={sending || amount <= 1} onClick={() => step(-1)}>
              <MinusIcon />
            </button>
            <Input id="stock-quantity" aria-describedby={out ? 'stock-quantity-max' : undefined} type="number" inputMode="numeric" min={1} max={MAX_QUANTITY} step={1} value={quantity} disabled={sending} onChange={(e) => edit({ quantity: e.target.value })} required />
            <button type="button" aria-label="One more" disabled={sending} onClick={() => step(1)}>
              <PlusIcon />
            </button>
          </div>
        </div>
        <Field label="Note" hint="optional">
          <Input value={reason} disabled={sending} onChange={(e) => edit({ reason: e.target.value })} maxLength={MAX_NOTE} placeholder="e.g. batch received 27 Oct" />
        </Field>
        <Outcome inventory={inventory} change={out ? -amount : amount} />
        <ErrorBox error={failed?.error} />
        <Button type="submit" variant="primary" size="lg" loading={sending}>
          {out ? 'Take out stock' : 'Add stock'}
        </Button>
        <p className="small muted">If the answer gets lost, you can send the same change again. It counts only once.</p>
      </form>
    </Card>
  );
}

/** What the change would do to the number shown; the service decides on the stock it has then. */
function Outcome({ inventory, change }: { inventory: Inventory; change: number }) {
  if (!Number.isSafeInteger(change) || change === 0) return null;
  const after = inventory.availableQuantity + change;
  if (after < 0) return <p className="st-too-much">More than the {inventory.availableQuantity} available to take out.</p>;
  return (
    <p>
      <strong>{after} available after this.</strong>
      {inventory.status === 'ACTIVE' && <span className="muted"> Shoppers will see “{stockLabel(stockLevel(after))}”.</span>}
    </p>
  );
}
