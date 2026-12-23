import { useState, type FormEvent } from 'react';
import { invitationAcceptor, isInvitationCode } from '../../../domain/members';
import { useAction, useMounted } from '../../../shared/lib/async';
import { Link, navigate } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../../../shared/ui/ui';
import { useMemberships } from '../membership';
import { merchantBase } from '../paths';

/** The code is typed or pasted here and lives in this form only: never in a link, storage or the console. */
export function AcceptInvitationPage() {
  const { invitations, memberships } = useServices();
  const mine = useMemberships();
  const mounted = useMounted();
  const [code, setCode] = useState('');
  // One for the page: it remembers a try without a clear answer.
  const [send] = useState(() => invitationAcceptor(invitations.accept, () => memberships.mine()));
  const accept = useAction(send);
  const text = code.trim();
  const problem = text !== '' && !isInvitationCode(text);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const joined = await accept.run(text);
    mine.reload(); // also after a failure: a lost answer may hide a merchant that is there now
    if (joined && mounted()) navigate(merchantBase(joined.merchantId));
  };

  return (
    <>
      <PageHeader crumbs={[{ to: '/seller/merchants', label: 'Your merchants' }, { label: 'Accept an invitation' }]} title="Accept an invitation" sub="The owner or a manager of the merchant gives you a code." />
      <Card>
        <form className="stack" onSubmit={onSubmit}>
          <Field label="Invitation code" hint="works once, for 7 days">
            <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required aria-invalid={problem} />
          </Field>
          {problem && <div className="small" style={{ color: 'var(--danger)' }}>A code has 43 letters, digits, “-” or “_”. Copy the whole code.</div>}
          <ErrorBox error={accept.error} />
          <div className="row">
            <Button type="submit" variant="primary" loading={accept.pending} disabled={problem}>
              Join the merchant
            </Button>
            <Link to="/seller/merchants">Your merchants</Link>
          </div>
        </form>
      </Card>
    </>
  );
}
