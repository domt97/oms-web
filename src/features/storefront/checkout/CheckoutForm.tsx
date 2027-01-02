import { useEffect, useId, useRef, useState, type Dispatch, type FormEvent, type InputHTMLAttributes, type SetStateAction } from 'react';
import { hasUnknownFacts, lineIssues, storeIssues, type Cart } from '../../../domain/cart';
import { addressOf, checkoutKeyOf, deliveryOf, deliveryProblems, feeOf, placeFailure, quoteIds, quotesError, totalWithFees, type CheckoutStart, type DeliveryForm } from '../../../domain/checkout';
import { afterFailedPlacing, afterPlacing, readAgain, type Stage } from '../../../domain/checkoutStage';
import { toAppError } from '../../../domain/errors';
import { formatMoney } from '../../../domain/money';
import { PROVINCES } from '../../../domain/provinces';
import { useAction } from '../../../shared/lib/async';
import { plural } from '../../../shared/lib/format';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, Field, Input, Notice, Select } from '../../../shared/ui/ui';
import { Told } from './Told';
import type { DeliveryFormState } from './useDeliveryForm';
import { useDeliveryQuotes } from './useDeliveryQuotes';

interface Props {
  userId: string;
  setStage: Dispatch<SetStateAction<Stage>>;
  cart: Cart;
  delivery: DeliveryFormState;
  /** Why the last try ordered nothing, from the server. */
  rejected?: string[];
  notice?: string;
}

/** From top to bottom. */
const FIELDS: Array<keyof DeliveryForm> = ['recipientName', 'phone', 'line1', 'line2', 'ward', 'city', 'postalCode'];

const CHECK_FIELDS = 'Please check the marked fields.';

/** Orders exactly what it shows: this cart with these prices, and fees for this address. */
export function CheckoutForm({ userId, setStage, cart, delivery: { form, change }, rejected, notice }: Props) {
  const { checkout } = useServices();
  const fees = useDeliveryQuotes(addressOf(form), cart.stores);
  // The fields left so far, or all after a try: nobody is told off while still typing.
  const [left, setLeft] = useState<ReadonlySet<keyof DeliveryForm>>(new Set());
  const [told, setTold] = useState<string>();
  const problems = deliveryProblems(form);
  const problemOf = (field: keyof DeliveryForm) => (left.has(field) ? problems[field] : undefined);

  // Also when the page opens with an address, as after a refusal: fees are asked for again then.
  useEffect(() => {
    fees.ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.city]);

  const allRight = Object.keys(problems).length === 0;
  useEffect(() => {
    if (allRight) setTold((t) => (t === CHECK_FIELDS ? undefined : t));
  }, [allRight]);

  const place = useAction(async (order: CheckoutStart) => {
    try {
      const started = await checkout.place(userId, order);
      const at = Date.now();
      setStage((s) => afterPlacing(s, started, at));
    } catch (e) {
      const failure = placeFailure(toAppError(e), { pricesShown: order.pricesDigest !== undefined });
      const sent = { cartId: order.cartId, version: order.version, failedAt: performance.now() };
      setStage((s) => afterFailedPlacing(s, failure, sent) ?? s);
      if (failure.then === 'tell' && !failure.reloadCart) setTold(failure.text);
    }
  });
  // The button lost the focus while it was off. Where the user is meanwhile, they stay.
  const placeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (told && !place.pending && document.activeElement === document.body) placeButton.current?.focus();
  }, [told, place.pending]);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTold(undefined);
    const delivery = deliveryOf(form);
    if (!delivery) {
      setLeft(new Set(FIELDS));
      setTold(CHECK_FIELDS);
      const wrong = e.currentTarget.elements.namedItem(FIELDS.find((f) => problems[f])!);
      if (wrong instanceof HTMLElement) wrong.focus();
      return;
    }
    const key = checkoutKeyOf(cart);
    const quotes = quoteIds(cart, fees.quotes);
    if (key && quotes && fees.isRead()) return void place.run({ ...key, pricesDigest: cart.pricesDigest, delivery, quotes });
    if (!quotes && !fees.loading && (fees.error || fees.quotes)) fees.askAgain();
    else fees.ask();
    setTold('Please check the delivery fee, then order.');
  };

  const text = (field: keyof DeliveryForm, label: string, rest?: InputHTMLAttributes<HTMLInputElement>) => (
    <TextField name={field} label={label} value={form[field]} problem={problemOf(field)} onChange={(e) => change({ [field]: e.target.value })} onBlur={() => setLeft((l) => new Set([...l, field]))} {...rest} />
  );
  const cityHelp = useId();
  const unavailable = cart.stores.some((s) => feeOf(fees.quotes?.find((q) => q.storeId === s.storeId)).show === 'unavailable');
  const hasFees = quoteIds(cart, fees.quotes) !== undefined;
  const total = totalWithFees(cart, fees.quotes);
  const orderCount = cart.stores.length;

  return (
    <form className="grid grid-checkout" onSubmit={onSubmit} noValidate>
      <div className="stack">
        {rejected && (
          <Told>
            <Notice tone="error">
              <strong>Your last try was not placed.</strong>
              <ul>
                {rejected.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <Link to="/cart">Open the cart</Link>
            </Notice>
          </Told>
        )}
        {notice && (
          <Told>
            <Notice tone="warn">{notice}</Notice>
          </Told>
        )}
        {hasUnknownFacts(cart) && (
          <Notice tone="warn">
            Some prices or stock could not be checked right now. They are checked again before you order.{' '}
            <Button size="sm" disabled={place.pending} onClick={() => setStage(readAgain)}>
              Try again
            </Button>
          </Notice>
        )}
        <Card title="Delivery address">
          <fieldset className="stack" disabled={place.pending} onBlur={fees.ask} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <div className="grid grid-2">
              {text('recipientName', 'Recipient', { autoComplete: 'name' })}
              {text('phone', 'Phone', { autoComplete: 'tel', inputMode: 'tel' })}
            </div>
            {text('line1', 'House number and street', { autoComplete: 'address-line1' })}
            {text('line2', 'Building, floor (optional)', { autoComplete: 'address-line2' })}
            <div className="grid grid-2">
              {text('ward', 'Ward or commune (optional)', { autoComplete: 'address-level3' })}
              <div>
                <Field label="Province or city">
                  <Select
                    name="city"
                    value={form.city}
                    onChange={(e) => change({ city: e.target.value })}
                    onBlur={() => setLeft((l) => new Set([...l, 'city' as const]))}
                    autoComplete="address-level1"
                    aria-invalid={!!problemOf('city')}
                    aria-describedby={cityHelp}
                  >
                    <option value="">Choose…</option>
                    {PROVINCES.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </Select>
                </Field>
                <div id={cityHelp} className="sf-issue">
                  {problemOf('city')}
                </div>
              </div>
            </div>
            {text('postalCode', 'Postal code (optional)', { autoComplete: 'postal-code' })}
          </fieldset>
        </Card>
        <Card title="Payment">Cash on delivery: you pay when your order arrives.</Card>
      </div>

      <div className="sf-summary">
        <Card title={plural(orderCount, 'order')}>
          <div className="stack">
            {cart.stores.map((s) => (
              <div key={s.storeId}>
                <strong>{s.storeName}</strong>
                {storeIssues(s).map((i) => (
                  <div key={i.text} className="sf-issue">
                    {i.text}
                  </div>
                ))}
                {s.lines.map((l) => (
                  <div key={l.lineId}>
                    <div className="row between">
                      <span>
                        {l.quantity} × {l.productName}
                        {l.skuName && <span className="muted"> ({l.skuName})</span>}
                      </span>
                      <span>{formatMoney(l.lineTotal, l.currency)}</span>
                    </div>
                    {l.note && <div className="small muted sf-order-note">Note: {l.note}</div>}
                    {lineIssues(l).map((i) => (
                      <div key={i.text} className={i.blocking ? 'sf-issue' : 'sf-issue info'}>
                        {i.text}
                      </div>
                    ))}
                  </div>
                ))}
                <div className="row between">
                  <span className="muted">Delivery</span>
                  <Fee loading={fees.loading} quote={fees.quotes?.find((q) => q.storeId === s.storeId)} asked={!!fees.quotes} />
                </div>
              </div>
            ))}
            <div className="row between" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <strong>{hasFees ? 'Total' : 'Total without delivery'}</strong>
              <span className="price" style={{ fontSize: 20 }}>
                {formatMoney(hasFees ? total : cart.total, cart.currency)}
              </span>
            </div>
            {fees.error && <span className="sf-issue">{quotesError(fees.error)}</span>}
            {(fees.error || fees.quotes?.some((q) => feeOf(q).show === 'retry')) && (
              <div>
                <Button size="sm" loading={fees.loading} onClick={fees.askAgain}>
                  Ask for the fee again
                </Button>
              </div>
            )}
            {cart.checkoutBlocked && (
              <span className="sf-issue">
                Some items need attention. <Link to="/cart">Open the cart</Link>
              </span>
            )}
            <div role="status">{told && <Notice tone="warn">{told}</Notice>}</div>
            <Button ref={placeButton} type="submit" variant="primary" className="btn-lg btn-block" loading={place.pending} disabled={cart.checkoutBlocked || unavailable}>
              Place {orderCount > 1 ? `${orderCount} orders` : 'order'}
            </Button>
          </div>
        </Card>
      </div>
    </form>
  );
}

function Fee({ loading, quote, asked }: { loading: boolean; quote: Parameters<typeof feeOf>[0]; asked: boolean }) {
  if (loading) return <span className="muted">…</span>;
  if (!asked) return <span className="small muted">Enter the address</span>;
  const fee = feeOf(quote);
  if (fee.show === 'fee') return <span>{formatMoney(fee.fee, fee.currency)}</span>;
  return <span className="sf-issue">{fee.show === 'unavailable' ? 'No delivery to this address' : 'Not known right now'}</span>;
}

function TextField({ label, problem, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; problem?: string }) {
  const help = useId();
  return (
    <div>
      <Field label={label}>
        <Input {...input} aria-invalid={!!problem} aria-describedby={help} />
      </Field>
      <div id={help} className="sf-issue">
        {problem}
      </div>
    </div>
  );
}
