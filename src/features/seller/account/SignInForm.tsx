import { useState, type FormEvent } from 'react';
import { accountError, type SignedOutReason } from '../../../domain/auth';
import { useAction } from '../../../shared/lib/async';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, ErrorBox, Field, Input } from '../../../shared/ui/ui';

const NOTICE: Record<SignedOutReason, string | undefined> = {
  none: undefined,
  left: 'You are signed out.',
  expired: 'Your session has ended. Sign in again to go on where you were.',
  passwordChanged: 'Your password was changed. Sign in with the new one.',
  passwordUnknown: 'It is not known whether your password was changed. Sign in with the new password; if that fails, use the old one.',
};

export function SignInForm({ reason, othersMayBeSignedIn, initialUsername, created }: { reason: SignedOutReason; othersMayBeSignedIn?: boolean; initialUsername: string; created: boolean }) {
  const { auth } = useServices();
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState('');
  const signIn = useAction(auth.login);
  const notice = created ? 'Account created. Sign in to continue.' : NOTICE[reason];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signIn.run(username.trim(), password);
    setPassword('');
  };

  return (
    <div className="sf-auth stack">
      {notice && (
        <div className={`notice ${reason === 'passwordUnknown' ? 'notice-warn' : ''}`} role="status">
          {notice}
          {othersMayBeSignedIn && ' Other browsers may still be signed in: after signing in, use “Sign out everywhere” on your account page.'}
        </div>
      )}
      <Card title="Sign in to the Seller Centre">
        <form className="stack" onSubmit={onSubmit}>
          <Field label="Username">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
          </Field>
          <Field label="Password">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} name="password" autoComplete="current-password" required />
          </Field>
          <ErrorBox error={signIn.error && accountError('signIn', signIn.error)} />
          <Button type="submit" variant="primary" className="btn-lg btn-block" loading={signIn.pending}>
            Sign in
          </Button>
        </form>
      </Card>
      {reason !== 'expired' && (
        <p className="small muted">
          No account yet? <Link to="/seller/sign-up">Create one</Link>.
        </p>
      )}
    </div>
  );
}
