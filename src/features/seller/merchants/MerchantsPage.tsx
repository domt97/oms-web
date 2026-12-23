import { useState, type FormEvent } from 'react';
import { isValidMerchantCode, MERCHANT_CODE_MAX } from '../../../domain/merchant';
import { useAction, useMounted } from '../../../shared/lib/async';
import { Link, navigate, Redirect } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, ButtonLink, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader } from '../../../shared/ui/ui';
import { ROLE_LABEL } from '../../../domain/members';
import { useMemberships } from '../membership';
import { merchantBase } from '../paths';

/** `/seller`: straight to the only merchant, else the list. */
export function SellerHome() {
  const mine = useMemberships();
  if (!mine.loaded && !mine.error) return <Loading />;
  return <Redirect to={mine.items.length === 1 && !mine.hasMore ? merchantBase(mine.items[0].merchantId) : '/seller/merchants'} />;
}

/** The signed-in user's merchants (BR-MER-09), and registering a new one (BR-MER-06: the user becomes its OWNER). */
export function MerchantsPage() {
  const { merchants } = useServices();
  const mine = useMemberships();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const mounted = useMounted();
  const register = useAction(merchants.register);
  const codeInvalid = code.trim() !== '' && !isValidMerchantCode(code);

  const onRegister = async (e: FormEvent) => {
    e.preventDefault();
    const m = await register.run(code, name);
    // Also after a failure: registering is not repeatable, and a lost answer may hide a merchant that now exists.
    mine.reload();
    if (m && mounted()) navigate(merchantBase(m.id));
  };

  return (
    <>
      <PageHeader title="Your merchants" sub="Open a business you work for, accept an invitation, or register a new one." actions={<ButtonLink to="/seller/accept-invitation">Accept an invitation</ButtonLink>} />
      <Card title="Merchants" pad={false}>
        {mine.error && (
          <div className="card-body stack">
            <ErrorBox error={mine.error} title="Could not load your merchants" />
            <div>
              <Button onClick={mine.reload}>Try again</Button>
            </div>
          </div>
        )}
        {!mine.loaded && !mine.error && <Loading />}
        {mine.loaded && mine.items.length === 0 && <Empty>You are not a member of any merchant yet. Accept an invitation, or register your business below.</Empty>}
        {mine.items.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Your role</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mine.items.map((m) => (
                  <tr key={m.merchantId}>
                    <td>
                      <Link to={merchantBase(m.merchantId)}>{m.merchantName}</Link>
                    </td>
                    <td>
                      <Badge>{ROLE_LABEL[m.role]}</Badge>
                    </td>
                    <td className="right">
                      <ButtonLink to={merchantBase(m.merchantId)} size="sm" variant="primary">
                        Open
                      </ButtonLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {mine.hasMore && (
          <div className="card-body">
            <Button onClick={mine.loadMore} loading={mine.loading}>
              Show more
            </Button>
          </div>
        )}
      </Card>
      <div style={{ height: 16 }} />
      <Card title="Register a merchant">
        <form className="stack" onSubmit={onRegister}>
          <Field label="Merchant code" hint={`letters and digits, max ${MERCHANT_CODE_MAX}, case-insensitive`}>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. TEAHOUSE" maxLength={MERCHANT_CODE_MAX + 4} required aria-invalid={codeInvalid} />
          </Field>
          {codeInvalid && <div className="small" style={{ color: 'var(--danger)' }}>Use letters (A–Z) and digits only: no spaces, symbols or accents.</div>}
          <Field label="Business name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tea House" maxLength={255} required />
          </Field>
          <ErrorBox error={register.error} title={register.error?.outcomeUnknown ? 'Look for the merchant in the list above before you register again' : undefined} />
          <div>
            <Button type="submit" variant="primary" loading={register.pending} disabled={codeInvalid}>
              Register
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
