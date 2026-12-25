import { useEffect, useState, type FormEvent } from 'react';
import { cartLoadError, isUnclear, placeError, storeItemCount, type Cart } from '../../../domain/cart';
import { formatPhone, phoneProblem } from '../../../domain/customer';
import { formatMoney } from '../../../domain/money';
import type { PaymentMethod } from '../../../domain/order';
import { useAction, useAsync, useMounted } from '../../../shared/lib/async';
import { plural } from '../../../shared/lib/format';
import { Link, navigate, Redirect } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, Field, Input, Loading, MockNotice, Notice, Textarea } from '../../../shared/ui/ui';
import { RequireSignIn } from '../account/RequireSignIn';

export function CheckoutPage() {
  return (
    <RequireSignIn what="checkout">
      {(user) => <LoadedCheckout userId={user.userId} />}
    </RequireSignIn>
  );
}

/** Loads the cart once: what the shopper sees is what is placed, and it stays while an unclear try is repeated. */
function LoadedCheckout({ userId }: { userId: string }) {
  const { cart } = useServices();
  const { data, error, reload } = useAsync(() => cart.load(userId), [cart, userId]);
  if (error)
    return (
      <Notice tone="error">
        <strong>Could not load your cart.</strong> {cartLoadError(error)}{' '}
        <Button size="sm" onClick={reload}>
          Try again
        </Button>
      </Notice>
    );
  if (!data) return <Loading />;
  if (data.stores.length === 0) return <Redirect to="/cart" />;
  return <Checkout userId={userId} cart={data} />;
}

function Checkout({ userId, cart }: { userId: string; cart: Cart }) {
  const { orders, profile } = useServices();
  const isMounted = useMounted();
  // BR-USR-15: the profile fills in what the shopper has not touched, whenever it arrives. Without it the fields are empty.
  const saved = useAsync(() => profile.get(userId), [profile, userId]).data;
  const [typedRecipient, setRecipient] = useState<string>();
  const [typedPhone, setPhone] = useState<string>();
  const recipient = typedRecipient ?? saved?.name ?? '';
  const phone = typedPhone ?? (saved ? formatPhone(saved.phone) : '');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [payment, setPayment] = useState<PaymentMethod>('COD');
  const place = useAction(orders.checkout);
  // Kept over later tries: a refusal says nothing about the one before it.
  const [unclear, setUnclear] = useState(false);
  useEffect(() => {
    if (place.error && isUnclear(place.error)) setUnclear(true);
  }, [place.error]);
  const wrongPhone = phone.trim() ? phoneProblem(phone) : undefined;
  const orderCount = cart.stores.length;
  const changed = place.error?.code === 'CART_CHANGED';

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const placed = await place.run({ customerId: userId, cart, delivery: { recipient: recipient.trim(), phone: phone.trim(), address: address.trim(), note: note.trim() || undefined }, payment });
    if (placed && isMounted()) navigate(`/orders?placed=${placed.length}`, { replace: true });
  };

  return (
    <>
      <div className="page-header">
        <h1>Checkout</h1>
      </div>
      <MockNotice>
        Demo checkout: orders are simulated in this browser. No stock is reserved, the shops are not notified, nothing is charged and the
        delivery fee is not quoted yet. Your cart is emptied when you place it.
      </MockNotice>
      <div style={{ height: 16 }} />
      <form className="grid grid-checkout" onSubmit={onSubmit}>
        <div className="stack">
          <Card title="Delivery address">
            <div className="stack">
              <div className="grid grid-2">
                <Field label="Recipient">
                  <Input value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="name" required />
                </Field>
                <Field label="Phone">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" required aria-invalid={!!wrongPhone} />
                </Field>
              </div>
              {wrongPhone && <span className="sf-issue">{wrongPhone}</span>}
              <Field label="Address">
                <Input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" placeholder="House number, street, ward, district, city" required />
              </Field>
              <Field label="Note for the shops">
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
          </Card>
          <Card title="Payment">
            <div className="stack">
              <label className="check">
                <input type="radio" name="pay" checked={payment === 'COD'} onChange={() => setPayment('COD')} /> Cash on delivery
              </label>
              <label className="check">
                <input type="radio" name="pay" checked={payment === 'ONLINE'} onChange={() => setPayment('ONLINE')} /> Pay online (demo)
              </label>
            </div>
          </Card>
        </div>

        <div className="sf-summary">
          <Card title={plural(orderCount, 'order')}>
            <div className="stack">
              {cart.stores.map((s) => (
                <div key={s.storeId} className="row between">
                  <span>
                    {s.storeName} <span className="small muted">· {plural(storeItemCount(s), 'item')}</span>
                  </span>
                  <span>{formatMoney(s.subtotal, s.currency)}</span>
                </div>
              ))}
              <div className="row between">
                <span className="muted">Delivery</span>
                <span className="small muted">Quoted by the delivery partner (not yet)</span>
              </div>
              <span className="small muted">Indicative total: each shop's current price applies.</span>
              <div className="row between" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <strong>Total</strong>
                <span className="price" style={{ fontSize: 20 }}>
                  {formatMoney(cart.total, cart.currency)}
                </span>
              </div>
              {place.error && (
                <Notice tone="error">
                  {placeError(place.error, unclear)} {changed && <Link to="/cart">Open the cart</Link>}
                </Notice>
              )}
              {cart.checkoutBlocked && (
                <span className="sf-issue">
                  Some items need attention. <Link to="/cart">Open the cart</Link>
                </span>
              )}
              <Button type="submit" variant="primary" className="btn-lg btn-block" loading={place.pending} disabled={cart.checkoutBlocked || changed || !!wrongPhone}>
                Place {orderCount > 1 ? `${orderCount} orders` : 'order'}
              </Button>
            </div>
          </Card>
        </div>
      </form>
    </>
  );
}
