import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { cartLoadError, type Cart } from '../../../domain/cart';
import { checkoutView, rejectionTexts, watchCheckoutMs, type Checkout } from '../../../domain/checkout';
import { afterRead, isStillNew, isStillOpen, type LostTry, type NewestRead, type Stage } from '../../../domain/checkoutStage';
import { useAsync, useWatch } from '../../../shared/lib/async';
import { Link, Redirect } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, ButtonLink, Card, Loading, Notice } from '../../../shared/ui/ui';
import { RequireSignIn } from '../account/RequireSignIn';
import { orderPath } from '../orders/parts';
import { CheckoutForm } from './CheckoutForm';
import { Told } from './Told';
import { useDeliveryForm, type DeliveryFormState } from './useDeliveryForm';

export function RealCheckoutPage() {
  return (
    <RequireSignIn what="checkout">
      {(user) => (
        <>
          <div className="page-header">
            <h1>Checkout</h1>
          </div>
          <CheckoutFlow userId={user.userId} />
        </>
      )}
    </RequireSignIn>
  );
}

interface Flow {
  userId: string;
  setStage: Dispatch<SetStateAction<Stage>>;
}

function CheckoutFlow({ userId }: { userId: string }) {
  const [stage, setStage] = useState<Stage>({ step: 'open', round: 0 });
  const delivery = useDeliveryForm(userId);
  // The names of the shops, for an order whose cart has gone.
  const names = useRef(new Map<string, string>());
  const flow = { userId, setStage };
  if (stage.step === 'waiting') return <Waiting {...flow} sent={stage.sent} earlier={stage.earlier} seenAt={stage.seenAt} />;
  if (stage.step === 'placed') return <Placed checkout={stage.checkout} earlier={stage.earlier} isNew={stage.isNew} names={names.current} />;
  return <Open key={stage.round} {...flow} stage={stage} delivery={delivery} names={names.current} />;
}

function Open({ userId, setStage, stage, delivery, names }: Flow & { stage: Extract<Stage, { step: 'open' }>; delivery: DeliveryFormState; names: Map<string, string> }) {
  const services = useServices();
  const { decided } = stage;
  const { data, error, loading, reload } = useAsync(async (): Promise<{ newest?: Checkout; cart: Cart; at: number }> => {
    const newest = decided ?? (await services.checkout.newest(userId)); // before the cart: see checkoutView
    const cart = await services.cart.load(userId);
    cart.stores.forEach((s) => names.set(s.storeId, s.storeName));
    return { newest, cart, at: Date.now() };
  }, [services, userId, decided]);

  if (error)
    return (
      <Notice tone="error">
        <strong>Could not load your cart.</strong> {cartLoadError(error)}{' '}
        <Button size="sm" loading={loading} onClick={reload}>
          Try again
        </Button>
      </Notice>
    );
  if (!data) return <Loading />;
  const { newest, cart, at } = data;
  const view = checkoutView(newest, cart, { followed: !!decided, triedAgain: stage.refusalIsOld });
  switch (view) {
    case 'waiting':
      return <Waiting userId={userId} setStage={setStage} earlier={stage.round > 0} seenAt={at} />;
    case 'placed':
      return <Placed checkout={newest!} earlier={false} isNew={false} names={names} />;
    case 'empty':
      return <Redirect to="/cart" />;
    case 'rejected':
    case 'form':
      return <CheckoutForm userId={userId} setStage={setStage} cart={cart} delivery={delivery} rejected={view === 'rejected' ? rejectionTexts(newest!, cart) : undefined} notice={stage.notice} />;
  }
}

const EARLIER = 'This order was started by an earlier try. The address and the phone number of that try count.';
const LONG_MS = 2 * 60_000;

function Waiting({ userId, setStage, sent, earlier, seenAt }: Flow & { sent?: LostTry; earlier: boolean; seenAt?: number }) {
  const { checkout } = useServices();
  const lastSeen = useRef(seenAt);
  const [since] = useState(() => performance.now());
  const { data, error, refreshing, refresh } = useWatch<NewestRead>(
    async () => {
      const askedAt = performance.now();
      return { newest: await checkout.newest(userId), askedAt, at: Date.now() };
    },
    { of: userId, waitMs: (read, watchedFor) => (read && !isStillOpen(read, sent) ? undefined : watchCheckoutMs(watchedFor)) },
  );
  useEffect(() => {
    if (!data) return;
    if (data.newest?.status === 'PLACING') lastSeen.current = data.at;
    const seenAt = lastSeen.current;
    setStage((s) => afterRead(s, data, { sent, earlier, seenAt }));
  }, [data, sent, earlier, setStage]);
  const known = data?.newest?.status === 'PLACING' || !sent;
  const long = data !== undefined && data.askedAt - since > LONG_MS;
  return (
    <Told>
      <div role="status" className="stack">
        <Loading label={known ? `We are placing your order. ${long ? 'It takes longer than usual.' : 'This usually takes a few seconds.'}` : 'We are checking whether your order was placed…'} />
        {known && long && <Notice>You can leave this page. Once it is placed, the order is in “My orders”.</Notice>}
        {known && earlier && <Notice>{EARLIER}</Notice>}
        {error && (
          <Notice tone="warn">
            No answer right now. Please do not order a second time.{' '}
            <Button size="sm" loading={refreshing} onClick={refresh}>
              Check again
            </Button>
          </Notice>
        )}
      </div>
    </Told>
  );
}

/** Also a result page left open must not call the order new the next day. */
function useStaysNew(wasNew: boolean): boolean {
  const [shownAt] = useState(() => Date.now());
  const [isNew, setIsNew] = useState(wasNew);
  useEffect(() => {
    if (!isNew) return;
    const timer = setInterval(() => setIsNew(isStillNew(shownAt, Date.now())), 5_000);
    return () => clearInterval(timer);
  }, [isNew, shownAt]);
  return isNew;
}

function Placed({ checkout, earlier, isNew: wasNew, names }: { checkout: Checkout; earlier: boolean; isNew: boolean; names: Map<string, string> }) {
  const { cart } = useServices();
  const isNew = useStaysNew(wasNew);
  useEffect(() => {
    void cart.refreshCount();
  }, [cart]);
  const several = checkout.orders.length > 1;
  return (
    <div className="stack">
      <Told>
        {isNew ? (
          <Notice tone="ok">
            <strong>{several ? `Your ${checkout.orders.length} orders were placed, one per shop.` : 'Your order was placed.'}</strong> {several ? 'Each shop' : 'The shop'} answers within 5 minutes. You pay in
            cash when it is delivered.
          </Notice>
        ) : (
          <Notice>
            <strong>{several ? 'Your last orders were placed.' : 'Your last order was placed.'}</strong> “My orders” shows what became of {several ? 'them' : 'it'}.
          </Notice>
        )}
        {earlier && <Notice>{EARLIER}</Notice>}
      </Told>
      <Card title={several ? 'Your orders' : 'Your order'}>
        <div className="stack">
          {checkout.orders.map((o) => (
            <div key={o.orderId} className="row between">
              <span>{names.get(o.storeId) ?? 'Order'}</span>
              <Link to={orderPath(o.orderId)}>{o.orderNumber}</Link>
            </div>
          ))}
        </div>
      </Card>
      <div className="row">
        <ButtonLink to="/orders" variant="primary">
          My orders
        </ButtonLink>
        <ButtonLink to="/">Continue shopping</ButtonLink>
      </div>
    </div>
  );
}
