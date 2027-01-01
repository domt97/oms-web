import { useEffect, useRef, useState } from 'react';
import {
  countdown,
  decideOrder,
  decisionText,
  failureTitle,
  needsAttention,
  rejectReasonLabel,
  resolveNote,
  secondsLeft,
  STAFF_REJECT_REASONS,
  statusBadge,
  storeOrdersError,
  withNote,
  type Decision,
  type DecisionNote,
  type StaffRejectReason,
  type StoreOrder,
  type StoreOrderList,
} from '../../../domain/storeOrder';
import { toAppError } from '../../../domain/errors';
import { can } from '../../../domain/membership';
import { formatMoney } from '../../../domain/money';
import { useKeyset, useObservable, usePolling } from '../../../shared/lib/async';
import { formatDateTime } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Notice, PageHeader, Select, Tabs } from '../../../shared/ui/ui';
import { useMerchant } from '../membership';
import { merchantBase, storeBase } from '../paths';

/** The window to accept is 5 minutes (BR-ORD-08). */
const RELOAD_MS = 15_000;
/** Without access every call is counted as refused on the server: ask less often. */
const NO_ACCESS_RELOAD_MS = 60_000;

interface Ids {
  merchantId: string;
  storeId: string;
}

/**
 * Does not load the store itself: orders must stay workable while stores-service is down. The waiting orders are kept
 * up to date whichever tab is open, also while the browser tab is hidden.
 */
export function StoreOrdersPage({ merchantId, storeId }: Ids) {
  const { storeOrders, auth } = useServices();
  const { stores, membership } = useMerchant();
  const signedIn = useObservable(auth).status === 'signedIn';
  const [tab, setTab] = useState<StoreOrderList>('PLACED');
  // Kept here, not in the order's card: the card goes away with the tab, or when the order leaves the list.
  const [notes, setNotes] = useState<DecisionNote[]>([]);
  // Orders answered here: an old list may still show them, also after their message was hidden.
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<Record<string, true>>({});
  const inFlight = useRef(new Set<string>());
  const waiting = usePolling(
    async () => {
      const sentAt = Date.now();
      return { ...(await storeOrders.list(merchantId, storeId, 'PLACED')), sentAt };
    },
    { of: storeId, everyMs: RELOAD_MS, notFoundMs: NO_ACCESS_RELOAD_MS, enabled: signedIn },
  );
  const count = waiting.data && `${waiting.data.items.length}${waiting.data.next ? '+' : ''}`;
  useTitle(signedIn && count && count !== '0' ? `(${count}) Orders waiting` : undefined);

  const decide = async (order: StoreOrder, decision: Decision) => {
    if (inFlight.current.has(order.id)) return;
    inFlight.current.add(order.id);
    setPending((p) => ({ ...p, [order.id]: true }));
    try {
      const result = await decideOrder(
        decision,
        () => (decision.action === 'accept' ? storeOrders.accept(merchantId, storeId, order.id) : storeOrders.reject(merchantId, storeId, order.id, decision.reason)),
        () => storeOrders.get(merchantId, storeId, order.id),
      );
      setDecided((ids) => new Set(ids).add(order.id));
      setNotes((all) => withNote(all, { order: result.order, decision, result }));
    } catch (e) {
      setNotes((all) => withNote(all, { order, decision, error: storeOrdersError(toAppError(e)) }));
    } finally {
      inFlight.current.delete(order.id);
      setPending(({ [order.id]: _done, ...others }) => others);
      waiting.refresh();
    }
  };

  // A decision that failed, and then the order is gone from the list: find out how it ended.
  const isListed = (orderId: string) => waiting.data?.items.some((o) => o.id === orderId) ?? false;
  const latestNotes = useRef(notes);
  latestNotes.current = notes;
  useEffect(() => {
    const listed = waiting.data?.items;
    if (!listed) return;
    for (const note of latestNotes.current) {
      if (!note.error || inFlight.current.has(note.order.id) || listed.some((o) => o.id === note.order.id)) continue;
      void resolveNote(note, () => storeOrders.get(merchantId, storeId, note.order.id)).then((resolved) => {
        if (resolved) setNotes((all) => all.map((n) => (n === note ? resolved : n)));
      });
    }
  }, [waiting.data, storeOrders, merchantId, storeId]);

  const storeName = stores.items.find((s) => s.id === storeId)?.name;
  return (
    <>
      <PageHeader crumbs={[{ to: merchantBase(merchantId), label: 'Stores' }, { to: storeBase(merchantId, storeId), label: storeName ?? 'This store' }]} title="Orders" sub={storeName} />
      <Tabs
        tabs={[
          { id: 'PLACED', label: count ? `Waiting (${count})` : 'Waiting' },
          { id: 'ACCEPTED', label: 'Accepted' },
          { id: 'REJECTED', label: 'Rejected' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="stack">
        <div className="stack" aria-live="polite">
          {notes
            .filter((n) => n.result || !(tab === 'PLACED' && isListed(n.order.id))) // else its card shows it
            .map((n) => (
              <Notice key={n.order.id} tone={n.error ? 'error' : n.result && !needsAttention(n.result) ? 'ok' : 'warn'}>
                <div className="row between">
                  <span>
                    {n.result && decisionText(n.result)}
                    {n.error && (
                      <>
                        <strong>{failureTitle(n)}.</strong> {n.error.message}
                        {waiting.data && !isListed(n.order.id) && ' It is no longer in the waiting list.'}
                      </>
                    )}
                    {n.result?.order.rejectReason === 'OUT_OF_STOCK' && <CorrectStock merchantId={merchantId} storeId={storeId} readOnly={membership !== undefined && !can(membership.role, 'adjustStock')} />}
                  </span>
                  <Button size="sm" variant="ghost" aria-label={`Hide the message about ${n.order.orderNumber}`} onClick={() => setNotes((all) => all.filter((x) => x !== n))}>
                    Hide
                  </Button>
                </div>
              </Notice>
            ))}
        </div>
        {tab === 'PLACED' ? (
          <>
            {waiting.error && (
              <ErrorBox error={storeOrdersError(waiting.error)} title={waiting.data ? 'Could not check for new orders. This list may be old; it is tried again by itself.' : 'Could not load the orders. It is tried again by itself.'} />
            )}
            {waiting.data ? (
              <WaitingOrders items={waiting.data.items} more={waiting.data.next !== undefined} serverTime={waiting.data.serverTime} sentAt={waiting.data.sentAt} ticking={signedIn} notes={notes} decided={decided} pending={pending} decide={decide} />
            ) : (
              !waiting.error && <Loading />
            )}
          </>
        ) : (
          <DecidedOrders key={`${storeId} ${tab}`} merchantId={merchantId} storeId={storeId} list={tab} />
        )}
      </div>
    </>
  );
}

/** BR-USR-06: STAFF may only look at the stock. */
function CorrectStock({ merchantId, storeId, readOnly }: Ids & { readOnly: boolean }) {
  if (readOnly) return <> Ask a manager to correct the stock, or shoppers can order it again.</>;
  return (
    <>
      {' '}
      <Link to={`${storeBase(merchantId, storeId)}/products`}>Correct the stock</Link>, or shoppers can order it again.
    </>
  );
}

function useTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

interface Deciding {
  notes: DecisionNote[];
  decided: ReadonlySet<string>;
  pending: Record<string, true>;
  decide: (order: StoreOrder, decision: Decision) => Promise<void>;
}

function WaitingOrders({ items, more, serverTime, sentAt, ticking, notes, decided, pending, decide }: Deciding & { items: StoreOrder[]; more: boolean; serverTime: string; sentAt: number; ticking: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  if (items.length === 0) return <Empty>No orders are waiting. New ones appear here by themselves.</Empty>;
  return (
    <>
      {items.map((o) => (
        <WaitingOrder
          key={o.id}
          order={o}
          left={secondsLeft(o.acceptDueAt, serverTime, now - sentAt)}
          note={notes.find((n) => n.order.id === o.id)}
          done={decided.has(o.id)}
          pending={pending[o.id] ?? false}
          decide={(decision) => void decide(o, decision)}
        />
      ))}
      {more && <Notice tone="warn">More orders are waiting. These are the most urgent; the others appear as you answer them.</Notice>}
    </>
  );
}

function WaitingOrder({ order, left, note, done, pending, decide }: { order: StoreOrder; left: number | undefined; note?: DecisionNote; done: boolean; pending: boolean; decide: (decision: Decision) => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<StaffRejectReason | ''>('');
  return (
    <Card
      title={order.orderNumber}
      actions={left !== undefined && !done && (left > 0 ? <Badge tone={left <= 60 ? 'danger' : 'warn'}>{countdown(left)} left to accept</Badge> : <Badge tone="danger">Time is up</Badge>)}
    >
      <div className="stack">
        <OrderLines order={order} />
        {note?.error && !pending && <ErrorBox error={note.error} title={failureTitle(note)} />}
        {!done && !rejecting && (
          <div className="row">
            <Button variant="primary" loading={pending} onClick={() => decide({ action: 'accept' })}>
              Accept
            </Button>
            <Button variant="danger" disabled={pending} onClick={() => setRejecting(true)}>
              Reject…
            </Button>
          </div>
        )}
        {!done && rejecting && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason) decide({ action: 'reject', reason });
            }}
          >
            <Field label="Why do you reject this order?">
              <Select value={reason} required autoFocus onChange={(e) => setReason(e.target.value as StaffRejectReason | '')}>
                <option value="">Choose a reason…</option>
                {STAFF_REJECT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {rejectReasonLabel(r)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="row">
              <Button type="submit" variant="danger" loading={pending} disabled={!reason}>
                Reject the order
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setRejecting(false)}>
                Back
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

function DecidedOrders({ merchantId, storeId, list }: Ids & { list: 'ACCEPTED' | 'REJECTED' }) {
  const { storeOrders } = useServices();
  const orders = useKeyset((after) => storeOrders.list(merchantId, storeId, list, after), storeId);
  const badge = (o: StoreOrder) => {
    const { label, tone } = statusBadge(o);
    return <Badge tone={tone}>{label}</Badge>;
  };
  return (
    <>
      <div>
        <Button size="sm" loading={orders.loading} onClick={orders.reload}>
          Refresh
        </Button>
      </div>
      {orders.error && <ErrorBox error={storeOrdersError(orders.error)} title="Could not load the orders" />}
      {orders.loaded && orders.items.length === 0 && <Empty>{list === 'ACCEPTED' ? 'No accepted orders yet.' : 'No rejected orders.'}</Empty>}
      {orders.items.map((o) => (
        <Card key={o.id} title={o.orderNumber} actions={badge(o)}>
          <OrderLines order={o} />
        </Card>
      ))}
      {orders.hasMore && (
        <div>
          <Button loading={orders.loading} onClick={orders.loadMore}>
            Show more
          </Button>
        </div>
      )}
    </>
  );
}

function OrderLines({ order }: { order: StoreOrder }) {
  return (
    <>
      <div className="small muted">
        Placed {formatDateTime(order.placedAt)}
        {order.acceptedAt && ` · accepted ${formatDateTime(order.acceptedAt)}`}
        {order.promisedReadyAt && ` · ready by ${formatDateTime(order.promisedReadyAt)}`}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Qty</th>
              <th>Product</th>
              <th className="right">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.sku}>
                <td>
                  <strong>{l.quantity} ×</strong>
                </td>
                <td>
                  {l.productName}
                  {l.skuName && ` · ${l.skuName}`}
                  <div className="small muted mono">{l.sku}</div>
                  {l.note && <div className="order-note">Note: {l.note}</div>}
                </td>
                <td className="right">{formatMoney(l.lineTotal, order.currency)}</td>
              </tr>
            ))}
            <tr>
              <td />
              <td>
                <strong>Items total</strong>
              </td>
              <td className="right">
                <strong>{formatMoney(order.itemsTotal, order.currency)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
