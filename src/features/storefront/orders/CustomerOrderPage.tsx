import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { cancelOrder, customerOrderError, endedText, orderBadge, orderSteps, readyBy, watchOrdersMs, type CancelResult, type CustomerOrder } from '../../../domain/customerOrder';
import { formatMoney } from '../../../domain/money';
import { useAction, useWatch } from '../../../shared/lib/async';
import { formatDateTime } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { StoreIcon } from '../../../shared/ui/icons';
import { Badge, Button, Card, Empty, Loading, Notice } from '../../../shared/ui/ui';
import { RequireSignIn } from '../account/RequireSignIn';
import { shopPath } from '../components';
import { OrderTotal } from './parts';

export function CustomerOrderPage({ orderId }: { orderId: string }) {
  return <RequireSignIn what="your order">{(user) => <OrderDetails userId={user.userId} orderId={orderId} />}</RequireSignIn>;
}

function OrderDetails({ userId, orderId }: { userId: string; orderId: string }) {
  const { customerOrders } = useServices();
  const { data: order, error, refreshing, refresh, settle } = useWatch(() => customerOrders.get(userId, orderId), {
    of: `${userId}/${orderId}`,
    waitMs: (o, watchedFor) => watchOrdersMs(o ? [o] : [], watchedFor),
  });
  const [result, setResult] = useState<CancelResult>();
  const heading = useRef<HTMLHeadingElement>(null);
  const cancel = useAction(async () => {
    const r = await cancelOrder(
      () => customerOrders.cancel(userId, orderId),
      () => customerOrders.get(userId, orderId),
    );
    setResult(r);
    settle(r.order);
    heading.current?.focus(); // the button that was pressed has gone
  });

  // 400: the id in the address is not one.
  if (!order && (error?.isNotFound || error?.status === 400))
    return (
      <Empty>
        This order was not found. <Link to="/orders">See your orders</Link>.
      </Empty>
    );
  if (!order && !error) return <Loading />;
  return (
    <div className="stack">
      <div className="small">
        <Link to="/orders">My orders</Link>
      </div>
      {error && (
        <Notice tone="error">
          <strong>{order ? 'Could not check for news. This may be old.' : 'Could not load your order.'}</strong> {customerOrderError(error)}{' '}
          <Button size="sm" loading={refreshing} onClick={refresh}>
            Try again
          </Button>
        </Notice>
      )}
      {order && (
        <>
          <Heading order={order} ref={heading} />
          <div role="status" className="stack">
            {/* A cancel that worked is told by the order itself. */}
            {result && !result.cancelled && <Notice tone="warn">{result.text}</Notice>}
            <Decision order={order} />
          </div>
          {order.canCancel && cancel.error && <Notice tone="error">{customerOrderError(cancel.error)}</Notice>}
          {order.status === 'PLACED' && (
            <div className="row">
              <Button loading={refreshing} onClick={refresh}>
                Check again
              </Button>
              {order.canCancel && <CancelButton pending={cancel.pending} onCancel={() => void cancel.run()} onGone={() => heading.current?.focus()} />}
            </div>
          )}
          <div className="grid grid-checkout">
            <Items order={order} />
            <div className="stack">
              <Steps order={order} />
              {order.delivery && <Delivery delivery={order.delivery} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Heading({ order, ref }: { order: CustomerOrder; ref: Ref<HTMLHeadingElement> }) {
  const badge = orderBadge(order.status);
  return (
    <div className="page-header">
      <div>
        <h1 ref={ref} tabIndex={-1}>
          Order {order.orderNumber}
        </h1>
        <div className="sub row">
          <StoreIcon size={18} />
          <Link to={shopPath(order)}>{order.storeName ?? 'Shop'}</Link>
        </div>
      </div>
      <Badge tone={badge.tone}>{badge.label}</Badge>
    </div>
  );
}

/** What the shop decided, or that it has not yet. */
function Decision({ order }: { order: CustomerOrder }) {
  const ended = endedText(order);
  const ready = readyBy(order);
  if (order.status === 'PLACED') return <Notice>The shop has not answered yet. It has 5 minutes; an order without an answer is rejected.</Notice>;
  if (ended) return <Notice tone={order.reason === 'CUSTOMER_CANCELLED' ? undefined : 'warn'}>{ended}</Notice>;
  if (order.status !== 'ACCEPTED' && !ready) return null;
  return (
    <Notice tone="ok">
      The shop has accepted your order.{ready && ` Ready by ${formatDateTime(ready)}.`}
    </Notice>
  );
}

/**
 * Asks once (BR-ORD-09). The focus goes to the harmless answer, back when the question closes, and to the pressed button after a failure.
 * `onGone`: the shop decided while the focus was in the question.
 */
function CancelButton({ pending, onCancel, onGone }: { pending: boolean; onCancel: () => void; onGone: () => void }) {
  const [asking, setAsking] = useState<boolean>();
  const question = useId();
  const group = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLButtonElement>(null);
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) pressed.current?.focus();
    wasPending.current = pending;
  }, [pending]);
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(
    () => () => {
      if (group.current?.contains(document.activeElement)) gone.current();
    },
    [],
  );
  if (!asking)
    return (
      <Button onClick={() => setAsking(true)} autoFocus={asking === false}>
        Cancel order…
      </Button>
    );
  return (
    <div className="row" role="group" aria-labelledby={question} ref={group}>
      <span id={question}>Are you sure? The order cannot be brought back.</span>
      <Button variant="danger" ref={pressed} loading={pending} onClick={onCancel} aria-describedby={question}>
        Cancel the order
      </Button>
      <Button disabled={pending} onClick={() => setAsking(false)} aria-describedby={question} autoFocus>
        Keep it
      </Button>
    </div>
  );
}

function Items({ order }: { order: CustomerOrder }) {
  const money = (amount: number | undefined) => formatMoney(amount, order.currency);
  return (
    <Card title="Items">
      <div className="stack">
        {order.lines.map((l) => (
          <div key={l.sku}>
            <div className="row between">
              <span>
                {l.quantity} × {l.productName}
                {l.skuName && <span className="muted"> ({l.skuName})</span>}
              </span>
              <span>{money(l.lineTotal)}</span>
            </div>
            <div className="small muted">{money(l.unitPrice)} each</div>
            {l.note && <div className="small sf-order-note">Note: {l.note}</div>}
          </div>
        ))}
        <div className="row between">
          <span>Items</span>
          <span>{money(order.itemsTotal)}</span>
        </div>
        {order.deliveryFee !== undefined && (
          <div className="row between">
            <span>Delivery</span>
            <span>{money(order.deliveryFee)}</span>
          </div>
        )}
        {order.total !== undefined && (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <OrderTotal order={order} />
          </div>
        )}
      </div>
    </Card>
  );
}

function Steps({ order }: { order: CustomerOrder }) {
  return (
    <Card title="What happened">
      <ol style={{ margin: 0, paddingLeft: 20 }}>
        {orderSteps(order).map((s) => (
          <li key={s.label}>
            {s.label}
            {s.at && <span className="muted"> · {formatDateTime(s.at)}</span>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Delivery({ delivery }: { delivery: NonNullable<CustomerOrder['delivery']> }) {
  return (
    <Card title="Delivery">
      <div>{delivery.recipientName}</div>
      <div>{delivery.phone}</div>
      <div className="muted" style={{ overflowWrap: 'anywhere' }}>
        {delivery.address.join(', ')}
      </div>
    </Card>
  );
}
