import { useState, type FormEvent } from 'react';
import { accountError, type PasswordChange } from '../../../domain/auth';
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from '../../../domain/staffAccount';
import { useAction } from '../../../shared/lib/async';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, ErrorBox, Field, IdChip, Input, PageHeader } from '../../../shared/ui/ui';
import { useConfirmLosingChanges, useStaffUser } from '../membership';
import { FieldProblem } from './SignUpForm';

/**
 * Change password and sign out everywhere (BR-USR-11). When the change ends the session (or its outcome is unknown) this
 * page goes away and the sign-in form says why.
 */
export function ChangePasswordPage() {
  const { auth } = useServices();
  const user = useStaffUser();
  const mayForget = useConfirmLosingChanges();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [done, setDone] = useState<PasswordChange>();
  const change = useAction(auth.changePassword);
  const [confirming, setConfirming] = useState(false);
  const everywhere = useAction(auth.signOutEverywhere);
  const nextProblem = next ? passwordProblem(next, user.displayName) : undefined;
  const repeatProblem = repeat && repeat !== next ? 'The two passwords differ.' : undefined;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!mayForget()) return; // the change may end this session
    setDone(undefined);
    setCurrent('');
    setNext('');
    setRepeat('');
    setDone(await change.run(current, next));
  };

  return (
    <>
      <PageHeader title="Your account" sub={<>Signed in as <strong>{user.displayName}</strong> · your user ID <IdChip id={user.userId} /></>} />
      <div className="grid grid-2">
        <Card title="Change password">
          <form className="stack" onSubmit={onSubmit}>
            <input type="text" name="username" autoComplete="username" value={user.displayName} readOnly hidden />
            <Field label="Current password">
              <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} name="current-password" autoComplete="current-password" required />
            </Field>
            <Field label="New password" hint={`${PASSWORD_MIN}–${PASSWORD_MAX} characters; common passwords are refused`}>
              <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} name="new-password" autoComplete="new-password" required aria-invalid={!!nextProblem} />
            </Field>
            <FieldProblem text={nextProblem} />
            <Field label="Repeat the new password">
              <Input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} name="repeat-password" autoComplete="new-password" required aria-invalid={!!repeatProblem} />
            </Field>
            <FieldProblem text={repeatProblem} />
            <ErrorBox error={change.error && accountError('password', change.error)} />
            {done && (
              <div className={`notice ${done.otherSessionsSignedOut ? 'notice-ok' : 'notice-warn'}`} role="status">
                {done.otherSessionsSignedOut
                  ? 'Password changed. Your other browsers are signed out within 5 minutes.'
                  : 'Password changed, but your other browsers could not be signed out. Use “Sign out everywhere”.'}
              </div>
            )}
            <div>
              <Button type="submit" variant="primary" loading={change.pending} disabled={!!(nextProblem || repeatProblem)}>
                Change password
              </Button>
            </div>
          </form>
        </Card>
        <Card title="Sign out everywhere">
          <div className="stack">
            <p className="small muted">Ends this session at once and every other browser of yours within 5 minutes.</p>
            <ErrorBox error={everywhere.error && accountError('signOutEverywhere', everywhere.error)} />
            <div className="row">
              {confirming ? (
                <>
                  <Button variant="danger" loading={everywhere.pending} onClick={() => mayForget() && void everywhere.run()}>
                    Yes, sign out everywhere
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button onClick={() => setConfirming(true)}>Sign out everywhere…</Button>
              )}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
