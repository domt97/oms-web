import { useEffect, useRef, useState } from 'react';
import { sortedImages, type Product, type Sku } from '../../../domain/catalog';
import { stockLabel, stockLevel, withSaved, type Inventory } from '../../../domain/inventory';
import { formatMoney } from '../../../domain/money';
import { NO_ADJUSTMENT, notSaved, type StockAdjustment } from '../../../domain/stockAdjustment';
import { useAsync, useObservable } from '../../../shared/lib/async';
import { formatDateTime, PRODUCT_STATUS_LABEL } from '../../../shared/lib/format';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, ButtonLink, Card, Crumbs, Empty, ErrorBox, IdChip, Img, Loading, Toast } from '../../../shared/ui/ui';
import { useMay } from '../access';
import { useStockChanges } from '../membership';
import { merchantBase, storeBase } from '../paths';
import { AdjustForm } from './AdjustForm';
import { describeChange, type StockAnswer } from './stockChanges';
import { StockOverview } from './StockOverview';

interface Props {
  merchantId: string;
  storeId: string;
  productId: string;
}

export function ProductDetailPage({ merchantId, storeId, productId }: Props) {
  const { products, inventory } = useServices();
  const product = useAsync(() => products.get(merchantId, storeId, productId), [products, merchantId, storeId, productId]);
  const stock = useAsync(() => inventory.byProduct(merchantId, storeId, productId), [inventory, merchantId, storeId, productId]);
  /** SKU code of the option shown; the first one until another is chosen. */
  const [chosen, setChosen] = useState<string>();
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

  const mayAdjust = useMay()('adjustStock');
  if (product.loading && !product.data) return <Loading />;
  if (product.error) return <ErrorBox error={product.error} title="Could not open the product" />;
  const p = product.data!;
  const bySku = new Map((stock.data ?? []).map((i) => [i.sku, i]));
  const sku = p.skus.find((s) => s.sku === chosen) ?? p.skus[0];
  const current = sku && bySku.get(sku.sku);
  const refresh = (
    <Button size="sm" onClick={stock.reload} loading={stock.loading}>
      Refresh
    </Button>
  );

  return (
    <>
      <Crumbs items={[{ to: merchantBase(merchantId), label: 'Stores' }, { to: `${base}/products`, label: 'Products' }, { label: p.name }]} />
      {/* Above the last numbers and the form: a change without an answer can still be sent again. */}
      {stock.error && (
        <div className="st-error">
          <Card title="Stock" actions={refresh}>
            <ErrorBox error={stock.error} title="Could not read stock (inventory-service)" />
            {stock.error.isNotFound && (
              <p className="small muted">Just registered, joined or got another role? It can take a few seconds until you may see the stock: press Refresh.</p>
            )}
          </Card>
        </div>
      )}
      <div className={current && mayAdjust ? 'st-page with-form' : 'st-page'}>
        <div className="st-product">
          <ProductSummaryCards product={p} merchantId={merchantId} storeId={storeId} />
          <Card title="Options">
            <div className="st-options">
              {p.skus.map((s) => (
                <OptionButton
                  key={s.id}
                  sku={s}
                  stockRead={!!stock.data}
                  inventory={bySku.get(s.sku)}
                  adjustment={adjustments.get(bySku.get(s.sku)?.id ?? '')?.state}
                  selected={s === sku}
                  onSelect={() => setChosen(s.sku)}
                />
              ))}
            </div>
          </Card>
          {p.description && (
            <details className="card card-body">
              <summary>Description</summary>
              <p>{p.description}</p>
            </details>
          )}
        </div>
        {!stock.error && !current && (
          <div className="st-numbers">
            <Card title={sku ? `Stock of ${optionName(sku)}` : 'Stock'} actions={refresh}>
              {!stock.data ? (
                <Loading />
              ) : !sku ? (
                <Empty>This product has no options.</Empty>
              ) : (
                <p className="muted">
                  This option has no stock record yet, so shoppers see it as Not available and cannot order it (BR-CAT-04). Stock is created asynchronously from the
                  ProductCreated / ProductUpdated events (Debezium → Kafka); press Refresh after a few seconds. If it stays empty, check the Debezium connector and
                  inventory-service.
                </p>
              )}
            </Card>
          </div>
        )}
        {sku && current && (
          <>
            <StockOverview
              key={current.id}
              merchantId={merchantId}
              storeId={storeId}
              inventory={current}
              title={`Stock of ${optionName(sku)}`}
              seen={seenByShoppers(p, sku, current)}
              actions={refresh}
            />
            {mayAdjust && (
              <div className="st-form">
                <AdjustForm key={current.id} inventory={current} optionName={optionName(sku)} productName={p.name} merchantId={merchantId} storeId={storeId} />
              </div>
            )}
          </>
        )}
      </div>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

const optionName = (sku: Sku) => sku.name || sku.sku;

function ProductSummaryCards({ product: p, merchantId, storeId }: { product: Product; merchantId: string; storeId: string }) {
  const may = useMay();
  return (
    <>
      <Img src={sortedImages(p)[0]?.imageUrl ?? p.thumbnailUrl} alt={p.name} className="st-photo" />
      <section className="card card-body stack">
        <div>
          <Badge tone={p.status === 'ACTIVE' ? 'ok' : undefined}>{PRODUCT_STATUS_LABEL[p.status]}</Badge>
        </div>
        <h1>{p.name}</h1>
        <div className="row small muted">
          <IdChip id={p.id} />
          <span>Created {formatDateTime(p.createdAt)}</span>
        </div>
        <div className="row">
          {p.version != null && may('manageCatalog') && (
            <ButtonLink to={`${storeBase(merchantId, storeId)}/products/${p.id}/edit`} variant="primary">
              Edit
            </ButtonLink>
          )}
          <a className="btn" href={`/product/${merchantId}/${storeId}/${p.id}`}>
            See in shop
          </a>
        </div>
      </section>
    </>
  );
}

function OptionButton({ sku, stockRead, inventory, adjustment = NO_ADJUSTMENT, selected, onSelect }: { sku: Sku; stockRead: boolean; inventory?: Inventory; adjustment?: StockAdjustment; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" className="st-option" aria-pressed={selected} onClick={onSelect}>
      <span className="what">
        <strong>{optionName(sku)}</strong>
        {sku.name && <span className="mono muted">{sku.sku}</span>}
        <span className="small muted">{formatMoney(sku.price, sku.currency)}</span>
      </span>
      {inventory && (
        <span className="left">
          <strong>{inventory.availableQuantity}</strong> <span className="small muted">available</span>
        </span>
      )}
      <span className="marks">
        {sku.status === 'INACTIVE' && <Badge>Not on sale</Badge>}
        {/* BR-INV-08: inventory follows the catalog a few seconds after a change. */}
        {(inventory ? inventory.status === 'INACTIVE' : stockRead) && <Badge tone="warn">Not orderable</Badge>}
        {/* Also for a seller who left the page before the answer came. */}
        {adjustment.phase === 'unanswered' && <Badge tone="warn">Change not confirmed</Badge>}
        {notSaved(adjustment) && <Badge tone="danger">Change not saved</Badge>}
      </span>
    </button>
  );
}

/** What the shop says about this option now. */
function seenByShoppers(p: Product, sku: Sku, inventory: Inventory): string {
  if (p.status !== 'ACTIVE' || sku.status !== 'ACTIVE') return 'Shoppers do not see this option';
  return `Shoppers see “${stockLabel(stockLevel(inventory.status === 'ACTIVE' ? inventory.availableQuantity : null))}”`;
}
