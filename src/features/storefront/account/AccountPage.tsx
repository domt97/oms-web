import { accountError, type SessionUser } from '../../../domain/auth';
import { PasswordCards } from '../../../shared/account/PasswordCards';
import { useAction } from '../../../shared/lib/async';
import { Link, navigate, safeReturnPath, useLocation } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, ErrorBox, PageHeader } from '../../../shared/ui/ui';
import { ProfileCard } from './ProfileCard';
import { RequireSignIn } from './RequireSignIn';

export function AccountPage() {
  const { search } = useLocation();
  const next = safeReturnPath(search.get('next'));
  return <RequireSignIn what="your account">{(user) => (search.get('welcome') === '1' ? <Welcome user={user} next={next} /> : <Account user={user} />)}</RequireSignIn>;
}

/** Right after signing in, for somebody without a profile. */
function Welcome({ user, next }: { user: SessionUser; next: string }) {
  return (
    <div className="sf-auth stack">
      <PageHeader title="Who receives your orders?" sub={<>You are signed in as <strong>{user.displayName}</strong>.</>} />
      <ProfileCard userId={user.userId} onSaved={() => navigate(next, { replace: true })} />
      <p className="small muted">
        <Link to={next}>Not now</Link>, you can do this later on your account page.
      </p>
    </div>
  );
}

function Account({ user }: { user: SessionUser }) {
  const { auth } = useServices();
  const signOut = useAction(auth.logout);
  return (
    <>
      <PageHeader title="Your account" sub={<>Signed in as <strong>{user.displayName}</strong></>} />
      <div className="stack" style={{ gap: 16 }}>
        <div className="grid grid-2">
          <ProfileCard userId={user.userId} />
          <Card title="Sign out">
            <div className="stack">
              <p className="small muted">This also signs you out of the Seller Centre in this browser.</p>
              <ErrorBox error={signOut.error && accountError('signOut', signOut.error)} />
              <div>
                <Button loading={signOut.pending} onClick={() => void signOut.run()}>
                  Sign out
                </Button>
              </div>
            </div>
          </Card>
        </div>
        <PasswordCards user={user} />
      </div>
    </>
  );
}
