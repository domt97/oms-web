import { useEffect, useState } from 'react';
import { customerOrderError, endedText, orderBadge, readyBy, watchOrdersMs, withNewest, withOlder, type CustomerOrder, type OrderList } from '../../../domain/customerOrder';
import { useAction, useWatch } from '../../../shared/lib/async';
import { formatDateTime } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { StoreIcon } from '../../../shared/ui/icons';
import { Badge, Button, ButtonLink, Empty, Loading, Notice } from '../../../shared/ui/ui';
import { RequireSignIn } from '../account/RequireSignIn';
import { shopPath } from '../components';
import { orderPath, OrderTotal } from './parts';

export function CustomerOrdersPage() {
  return <RequireSignIn what="your orders">{(user) => <Orders userId={user.userId} />}</RequireSignIn>;
}

function Orders({ userId }: { userId: string }) {
  const { customerOrders } = useServices();
  const newest = useWatch(() => customerOrders.list(userId), { of: userId, waitMs: (page, watchedFor) => watchOrdersMs(page?.items ?? [], watchedFor) });
  const [list, setList] = useState<OrderList>();
  useEffect(() => {
    if (newest.data) setList((shown) => withNewest(shown, newest.data!));
  }, [newest.data]);
  const more = useAction(async (after: string) => {
    const page = await customerOrders.list(userId, after);
    setList((shown) => withOlder(shown, after, page));
  });

  return (
    <>
      <div className="page-header">
        <h1>My orders</h1>
      </div>
      <div className="stack">
        {newest.error && (
          <Notice tone="error">
            <strong>{list ? 'Could not check for news. This list may be old.' : 'Could not load your orders.'}</strong> {customerOrderError(newest.error)}{' '}
            <Button size="sm" loading={newest.refreshing} onClick={newest.refresh}>
              Try again
            </Button>
          </Notice>
        )}
        {!list && !newest.error && <Loading />}
        {list?.items.length === 0 && (
          <Empty>
            <div className="stack" style={{ alignItems: 'center' }}>
              <span>No orders yet.</span>
              <ButtonLink to="/" variant="primary">
                Start shopping
              </ButtonLink>
            </div>
          </Empty>
        )}
        {list?.items.map((o) => <OrderCard key={o.id} order={o} />)}
        {more.error && <Notice tone="error">{customerOrderError(more.error)}</Notice>}
        {list?.next !== undefined && (
          <div>
            <Button loading={more.pending} onClick={() => void more.run(list.next!)}>
              Show more
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

const LINES_SHOWN = 3;

function OrderCard({ order }: { order: CustomerOrder }) {
  const badge = orderBadge(order.status);
  const ended = endedText(order);
  const ready = readyBy(order);
  const others = order.lines.length - LINES_SHOWN;
  return (
    <section className="sf-cart-shop" aria-label={`Order ${order.orderNumber}`}>
      <header>
        <StoreIcon size={18} />
        <Link to={shopPath(order)}>
          <strong>{order.storeName ?? 'Shop'}</strong>
        </Link>
        <span className="spacer" />
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </header>
      <div className="card-body stack">
        {ended && <div>{ended}</div>}
        {ready && <div>Ready by {formatDateTime(ready)}</div>}
        <div>
          {order.lines.slice(0, LINES_SHOWN).map((l) => (
            <div key={l.sku}>
              {l.quantity} × {l.productName}
              {l.skuName && <span className="muted"> ({l.skuName})</span>}
            </div>
          ))}
          {others > 0 && <div className="muted">and {others} more</div>}
        </div>
        <div className="row between">
          <span className="small muted">
            {formatDateTime(order.placedAt)} · <span className="mono">{order.orderNumber}</span>
          </span>
          <OrderTotal order={order} />
        </div>
        <div>
          <ButtonLink to={orderPath(order.id)} size="sm">
            See the order
          </ButtonLink>
        </div>
      </div>
    </section>
  );
}
