import type { ReactNode } from 'react';
import { checkedTrend, movementEffect, stockVersion, type Inventory, type MovementEffect, type StockMovement, type StockPoint } from '../../../domain/inventory';
import { useAsync, useKeyset, type PagedState } from '../../../shared/lib/async';
import { formatDateTime, formatDay, movementLabel } from '../../../shared/lib/format';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, Empty, ErrorBox, Loading } from '../../../shared/ui/ui';

interface Props {
  merchantId: string;
  storeId: string;
  inventory: Inventory;
  title: string;
  seen: string;
  actions: ReactNode;
}

/** The numbers with the chart, and the history. Two blocks: on a phone the form stands between them. */
export function StockOverview({ merchantId, storeId, inventory, title, seen, actions }: Props) {
  const { inventory: port } = useServices();
  // The history follows the numbers above it.
  const version = stockVersion(inventory);
  const history = useKeyset((after) => port.movements(merchantId, storeId, inventory.id, after), version);
  // Labelled with what it was asked for: an answer for older numbers may still arrive, or stay after a failed read.
  const check = useAsync(() => port.byProduct(merchantId, storeId, inventory.productId).then((stock) => ({ of: version, stock })), [port, version, history.loaded], history.loaded);
  const trend = history.loaded ? checkedTrend(inventory, history.items, check.data) : undefined;

  return (
    <>
      <div className="st-numbers">
        <Card title={title} actions={actions}>
          <p className="small muted">{seen}</p>
          <dl className="st-figures">
            <Figure label="available to sell" value={inventory.availableQuantity} main />
            <Figure label="on hand" value={inventory.quantity} />
            <Figure label="held for orders" value={inventory.reservedQuantity} />
          </dl>
          {trend && <StockChart points={trend} />}
        </Card>
      </div>
      <div className="st-history">
        <History list={history} />
      </div>
    </>
  );
}

function Figure({ label, value, main }: { label: string; value: number; main?: boolean }) {
  const long = String(value).length > 5;
  return (
    <div className={['st-figure', main && 'main', long && 'long'].filter(Boolean).join(' ')}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** On-hand stock after each of the last changes; the history below has the same facts as a table. */
function StockChart({ points }: { points: StockPoint[] }) {
  const highest = Math.max(1, ...points.map((p) => p.onHand));
  return (
    <figure className="st-chart">
      <figcaption className="small muted">On hand after each of the last changes</figcaption>
      <div role="img" aria-label={`On hand, oldest first: ${points.map((p) => p.onHand).join(', ')}`}>
        {points.map((p, i) => (
          <div key={p.movement?.id ?? 'before'} title={p.movement ? `${describe(p.movement)} · ${formatDateTime(p.movement.createdAt)} · ${p.onHand} on hand` : `${p.onHand} on hand before these changes`}>
            <strong>{p.onHand < 10_000 ? p.onHand : compact.format(p.onHand)}</strong>
            <span className="plot">
              <span className={i === points.length - 1 ? 'bar now' : 'bar'} style={{ height: `${(p.onHand / highest) * 100}%` }} />
            </span>
            <span className="small muted">{p.movement ? formatDay(p.movement.createdAt) : 'Before'}</span>
          </div>
        ))}
      </div>
    </figure>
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
const signed = (m: StockMovement) => `${QTY_SIGN[movementEffect(m.type)]}${m.quantity}`;
const describe = (m: StockMovement) => `${movementLabel(m.type)} ${signed(m)}`;

function History({ list }: { list: PagedState<StockMovement> }) {
  return (
    <Card title="History" pad={false}>
      {list.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th className="num">Change</th>
                <th className="not-sm">Note</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((m) => (
                <tr key={m.id}>
                  <td className="small muted">{formatDateTime(m.createdAt)}</td>
                  <td>
                    {movementLabel(m.type)}
                    {m.reason && <div className="small muted only-sm">{m.reason}</div>}
                  </td>
                  <td className="num" style={{ color: QTY_COLOR[movementEffect(m.type)], fontWeight: 700 }}>
                    {signed(m)}
                  </td>
                  <td className="small st-note not-sm">{m.reason || '—'}</td>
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
