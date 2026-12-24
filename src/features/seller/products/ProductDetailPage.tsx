import { useEffect, useRef, useState, type FormEvent } from 'react';
import { sortedImages, type Sku } from '../../../domain/catalog';
import { isStockOut, movementEffect, STOCK_IN_TYPES, STOCK_OUT_TYPES, withSaved, type Inventory, type MovementEffect, type StockMovementType } from '../../../domain/inventory';
import { formatMoney } from '../../../domain/money';
import { MAX_NOTE, MAX_QUANTITY, NO_ADJUSTMENT, notSaved, type StockAdjustment, type StockChange } from '../../../domain/stockAdjustment';
import { useAsync, useKeyset, useObservable } from '../../../shared/lib/async';
import { formatDateTime, MOVEMENT_LABEL, movementLabel, PRODUCT_STATUS_LABEL } from '../../../shared/lib/format';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, ButtonLink, Card, Empty, ErrorBox, Field, IdChip, Img, Input, Loading, Notice, PageHeader, Select, Toast } from '../../../shared/ui/ui';
import { useMay } from '../access';
import { useStockChanges } from '../membership';
import { merchantBase, storeBase } from '../paths';
import { describeChange, type StockAnswer } from './stockChanges';

interface Props {
  merchantId: string;
  storeId: string;
  productId: string;
}

export function ProductDetailPage({ merchantId, storeId, productId }: Props) {
  const { products, inventory } = useServices();
  const product = useAsync(() => products.get(merchantId, storeId, productId), [products, merchantId, storeId, productId]);
  const stock = useAsync(() => inventory.byProduct(merchantId, storeId, productId), [inventory, merchantId, storeId, productId]);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const base = storeBase(merchantId, storeId);

  // Every answer, also to a change sent from a page left meanwhile (the toast names its option).
  const changes = useStockChanges();
  const adjustments = useObservable(changes);
  const onAnswer = (answer: StockAnswer) => {
    if ('saved' in answer) {
      stock.setData((list) => list && withSaved(list, answer.saved));
      setToast(`Saved: ${describeChange(answer.change)} · ${answer.saved.sku}`);
    }
    // Read again: another read may have come from before the change, and after a 409 the numbers were old.
    if ('saved' in answer || answer.error.status === 409) stock.reload();
  };
  const latest = useRef(onAnswer);
  latest.current = onAnswer;
  useEffect(() => {
    return changes.onAnswer((_id, answer) => latest.current(answer));
  }, [changes]);

  const may = useMay();
  if (product.loading && !product.data) return <Loading />;
  if (product.error) return <ErrorBox error={product.error} title="Could not open the product" />;
  const p = product.data!;
  const bySku = new Map((stock.data ?? []).map((i) => [i.sku, i]));
  const selectedInventory = stock.data?.find((i) => i.id === selected);
  const images = sortedImages(p);

  return (
    <>
      <PageHeader
        crumbs={[{ to: merchantBase(merchantId), label: 'Stores' }, { to: `${base}/products`, label: 'Products' }, { label: p.name }]}
        title={p.name}
        sub={
          <span className="row">
            <Badge tone={p.status === 'ACTIVE' ? 'ok' : undefined}>{PRODUCT_STATUS_LABEL[p.status]}</Badge>
            <IdChip id={p.id} />
            <span className="small">Created {formatDateTime(p.createdAt)}</span>
          </span>
        }
        actions={
          <span className="row">
            {p.version != null && may('manageCatalog') && (
              <ButtonLink to={`${base}/products/${p.id}/edit`} variant="primary">
                Edit
              </ButtonLink>
            )}
            <a className="btn" href={`/product/${merchantId}/${storeId}/${p.id}`}>
              View as shopper
            </a>
          </span>
        }
      />
      <div className="grid grid-side">
        <Card title="Images & description">
          <div className="stack">
            <Img src={images[0]?.imageUrl ?? p.thumbnailUrl} alt={p.name} className="lg" />
            <p style={{ whiteSpace: 'pre-line' }}>{p.description || <span className="muted">No description.</span>}</p>
          </div>
        </Card>
        <Card
          title="Options & stock"
          actions={
            <Button size="sm" onClick={stock.reload} loading={stock.loading}>
              Refresh
            </Button>
          }
          pad={false}
        >
          {stock.error && (
            <div className="card-body">
              <ErrorBox error={stock.error} title="Could not read stock (inventory-service)" />
              {stock.error.isNotFound && (
                <p className="small muted">Just registered, joined or got another role? It can take a few seconds until you may see the stock: press Refresh.</p>
              )}
            </div>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th className="num">Price</th>
                  <th className="num">On hand</th>
                  <th className="num">Reserved</th>
                  <th className="num">Available</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.skus.map((sku) => (
                  <SkuRow key={sku.id} sku={sku} inventory={bySku.get(sku.sku)} adjustment={adjustments.get(bySku.get(sku.sku)?.id ?? '')?.state} selected={selected} onSelect={setSelected} mayAdjust={may('adjustStock')} />
                ))}
              </tbody>
            </table>
          </div>
          {stock.data && p.skus.some((sku) => !bySku.has(sku.sku)) && (
            <div className="card-body small muted">
              Some options have no stock record yet, so shoppers see them as Not available and cannot order them (BR-CAT-04). Stock is created asynchronously from the
              ProductCreated / ProductUpdated events (Debezium → Kafka); press Refresh after a few seconds. If it stays empty, check the Debezium connector and inventory-service.
            </div>
          )}
        </Card>
      </div>
      {selectedInventory && (
        <>
          <div style={{ height: 16 }} />
          <div className="grid grid-2">
            {may('adjustStock') && <AdjustForm key={selectedInventory.id} inventory={selectedInventory} productName={p.name} merchantId={merchantId} storeId={storeId} />}
            <Movements merchantId={merchantId} storeId={storeId} inventoryId={selectedInventory.id} version={selectedInventory.updatedAt} />
          </div>
        </>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function SkuRow({ sku, inventory, adjustment = NO_ADJUSTMENT, selected, onSelect, mayAdjust }: { mayAdjust: boolean; sku: Sku; inventory?: Inventory; adjustment?: StockAdjustment; selected: string | null; onSelect: (id: string | null) => void }) {
  const isSelected = !!inventory && inventory.id === selected;
  return (
    <tr style={isSelected ? { background: 'var(--brand-soft)' } : undefined}>
      <td>
        <div className="mono">{sku.sku}</div>
        {sku.name && <div className="small muted">{sku.name}</div>}
        {sku.status === 'INACTIVE' && <Badge>Not on sale</Badge>}
        {/* BR-INV-08: inventory follows the catalog a few seconds after a change. */}
        {inventory?.status === 'INACTIVE' && <Badge tone="warn">Not orderable</Badge>}
        {/* Also for a seller who left the page before the answer came. */}
        {adjustment.phase === 'unanswered' && <Badge tone="warn">Change not confirmed</Badge>}
        {notSaved(adjustment) && <Badge tone="danger">Change not saved</Badge>}
      </td>
      <td className="num">{formatMoney(sku.price, sku.currency)}</td>
      {inventory ? (
        <>
          <td className="num">{inventory.quantity}</td>
          <td className="num">{inventory.reservedQuantity}</td>
          <td className="num">
            <strong>{inventory.availableQuantity}</strong>
          </td>
          <td className="right">
            <Button size="sm" variant={isSelected ? 'primary' : undefined} onClick={() => onSelect(isSelected ? null : inventory.id)}>
              {isSelected ? 'Selected' : mayAdjust ? 'Adjust stock' : 'Stock history'}
            </Button>
          </td>
        </>
      ) : (
        <td colSpan={4} className="muted small">
          no stock record yet <Badge tone="warn">Not orderable</Badge>
        </td>
      )}
    </tr>
  );
}

// Holds change the reserved quantity, not the stock on hand: shown neutral, without a sign (BR-INV-05).
const QTY_COLOR: Record<MovementEffect, string> = {
  in: 'var(--ok)',
  out: 'var(--danger)',
  hold: 'var(--muted)',
  hold_release: 'var(--muted)',
  unknown: 'var(--muted)',
};
const QTY_SIGN: Record<MovementEffect, string> = { in: '+', out: '−', hold: '', hold_release: '', unknown: '' };

interface Fields {
  type: StockMovementType;
  quantity: string;
  reason: string;
}
const EMPTY: Fields = { type: 'RECEIVE', quantity: '', reason: '' };
const toFields = (c: StockChange): Fields => ({ type: c.type, quantity: String(c.quantity), reason: c.reason ?? '' });

function AdjustForm({ inventory, productName, merchantId, storeId }: { inventory: Inventory; productName: string; merchantId: string; storeId: string }) {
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
  const out = isStockOut(type);
  const tooMuch = out && Number(quantity) > inventory.availableQuantity;

  const send = async (change: StockChange) => {
    if (await changes.send({ merchantId, storeId, inventoryId: inventory.id, sku: inventory.sku, productName }, change)) {
      setTyped({ ...EMPTY, type: change.type });
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send({ type, quantity: Number(quantity), reason: reason.trim() || undefined });
  };

  const title = `Adjust stock · ${inventory.sku}`;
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
          <div>
            <Button variant="primary" loading={sending} onClick={() => void send(state.change)}>
              Send again
            </Button>
          </div>
        </div>
      </Card>
    );
  }
  return (
    <Card title={title}>
      <form className="stack" onSubmit={onSubmit}>
        <div className="grid grid-2">
          <Field label="Type">
            <Select value={type} disabled={sending} onChange={(e) => edit({ type: e.target.value as StockMovementType })}>
              <optgroup label="Stock in">
                {STOCK_IN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {MOVEMENT_LABEL[t]}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Stock out">
                {STOCK_OUT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {MOVEMENT_LABEL[t]}
                  </option>
                ))}
              </optgroup>
            </Select>
          </Field>
          <Field label="Quantity" hint={out ? `max ${inventory.availableQuantity}` : undefined}>
            <Input type="number" min={1} max={MAX_QUANTITY} step={1} value={quantity} disabled={sending} onChange={(e) => edit({ quantity: e.target.value })} required />
          </Field>
        </div>
        <Field label="Note">
          <Input value={reason} disabled={sending} onChange={(e) => edit({ reason: e.target.value })} maxLength={MAX_NOTE} placeholder="e.g. batch received 27 Oct" />
        </Field>
        {tooMuch && <div className="small" style={{ color: 'var(--warn)' }}>More than available; the backend will reject it.</div>}
        <ErrorBox error={failed?.error} />
        <div>
          <Button type="submit" variant="primary" loading={sending}>
            {out ? 'Remove stock' : 'Add stock'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** `version` changes with every stock and hold write, so the history follows the numbers above it. */
function Movements({ merchantId, storeId, inventoryId, version }: { merchantId: string; storeId: string; inventoryId: string; version: string }) {
  const { inventory } = useServices();
  const list = useKeyset((after) => inventory.movements(merchantId, storeId, inventoryId, after), `${inventoryId} ${version}`);
  return (
    <Card title="Stock movements" pad={false}>
      {list.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Type</th>
                <th className="num">Qty</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((m) => (
                <tr key={m.id}>
                  <td className="small">{formatDateTime(m.createdAt)}</td>
                  <td>{movementLabel(m.type)}</td>
                  <td className="num" style={{ color: QTY_COLOR[movementEffect(m.type)] }}>
                    {QTY_SIGN[movementEffect(m.type)]}
                    {m.quantity}
                  </td>
                  <td className="small muted">{m.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.loaded && !list.error && list.items.length === 0 && <Empty>No stock changes yet.</Empty>}
      {(list.error || !list.loaded || list.hasMore) && (
        <div className="card-body stack">
          <ErrorBox error={list.error} title="Could not read the history" />
          {list.loading && !list.loaded ? (
            <Loading />
          ) : (
            <div>
              <Button size="sm" loading={list.loading} onClick={list.loaded ? list.loadMore : list.reload}>
                {list.loaded ? 'Show more' : 'Try again'}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
