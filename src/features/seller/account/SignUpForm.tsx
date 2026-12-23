import { useState, type FormEvent } from 'react';
import { accountError } from '../../../domain/auth';
import { HANDLE_MAX, HANDLE_MIN, handleProblem, PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from '../../../domain/staffAccount';
import { useAction } from '../../../shared/lib/async';
import { Link } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, ErrorBox, Field, Input } from '../../../shared/ui/ui';

export function FieldProblem({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <div className="small" style={{ color: 'var(--danger)' }}>
      {text}
    </div>
  );
}

/** Creates a staff account (BR-USR-08); the user signs in next. */
export function SignUpForm({ onCreated }: { onCreated: (username: string) => void }) {
  const { auth } = useServices();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const signUp = useAction((u: string, p: string) => auth.signUp(u, p).then(() => true));
  const usernameProblem = username ? handleProblem(username) : undefined;
  const newProblem = password ? passwordProblem(password, username) : undefined;
  const repeatProblem = repeat && repeat !== password ? 'The two passwords differ.' : undefined;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPassword('');
    setRepeat('');
    if (await signUp.run(username, password)) onCreated(username);
  };

  return (
    <div className="sf-auth stack">
      <Card title="Create a Seller Centre account">
        <form className="stack" onSubmit={onSubmit}>
          <Field label="Username" hint={`${HANDLE_MIN}–${HANDLE_MAX} characters: a–z, 0–9, . _ -`}>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required aria-invalid={!!usernameProblem} />
          </Field>
          <FieldProblem text={usernameProblem} />
          <Field label="Password" hint={`${PASSWORD_MIN}–${PASSWORD_MAX} characters; common passwords are refused`}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} name="new-password" autoComplete="new-password" required aria-invalid={!!newProblem} />
          </Field>
          <FieldProblem text={newProblem} />
          <Field label="Repeat the password">
            <Input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} name="repeat-password" autoComplete="new-password" required aria-invalid={!!repeatProblem} />
          </Field>
          <FieldProblem text={repeatProblem} />
          <ErrorBox error={signUp.error && accountError('signUp', signUp.error)} />
          <Button type="submit" variant="primary" className="btn-lg btn-block" loading={signUp.pending} disabled={!!(usernameProblem || newProblem || repeatProblem)}>
            Create account
          </Button>
        </form>
      </Card>
      <p className="small muted">
        Keep the password safe: there is no “forgot password” yet. Already have an account? <Link to="/seller/sign-in">Sign in</Link>.
      </p>
    </div>
  );
}
