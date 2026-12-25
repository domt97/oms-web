import { useState, type FormEvent } from 'react';
import { formatPhone, nameProblem, parsePhone, phoneProblem, profileLoadError, profileProblem, type Profile, type ProfileProblem } from '../../../domain/customer';
import { toAppError } from '../../../domain/errors';
import { FieldProblem } from '../../../shared/account/SignUpForm';
import { useAction, useAsync, useMounted } from '../../../shared/lib/async';
import { useServices } from '../../../shared/lib/services';
import { Button, Card, Field, Input, Loading, Notice } from '../../../shared/ui/ui';

/** `onSaved`: called after a save with a clear answer. */
export function ProfileCard({ userId, onSaved }: { userId: string; onSaved?: () => void }) {
  const { profile } = useServices();
  const loaded = useAsync(async () => ({ profile: await profile.get(userId) }), [profile, userId]);
  if (loaded.data) return <ProfileForm userId={userId} initial={loaded.data.profile} onSaved={onSaved} />;
  return (
    <Card title="Your details">
      {loaded.error ? (
        <div className="stack">
          <Notice tone="error">
            <strong>Could not load your details</strong>
            <div>{profileLoadError(loaded.error)}</div>
          </Notice>
          <div>
            <Button onClick={loaded.reload}>Try again</Button>
          </div>
        </div>
      ) : (
        <Loading />
      )}
    </Card>
  );
}

/** The profile is not the one the form was loaded with; `unread`: could not be read yet. `maybeOwn`: a try without an answer may have done it. */
type Elsewhere = { saved?: Profile; unread?: boolean; maybeOwn: boolean };

function ProfileForm({ userId, initial, onSaved }: { userId: string; initial: Profile | undefined; onSaved?: () => void }) {
  const { profile } = useServices();
  const isMounted = useMounted();
  // The profile a save replaces. Undefined: there is none, a save creates it.
  const [base, setBase] = useState(initial);
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial ? formatPhone(initial.phone) : '');
  const [elsewhere, setElsewhere] = useState<Elsewhere>();
  const [problem, setProblem] = useState<ProfileProblem>();
  // Per action, until one of its tries gets a clear answer.
  const [unclear, setUnclear] = useState<'save' | 'delete'>();
  const [done, setDone] = useState<'saved' | 'deleted'>();
  const [confirming, setConfirming] = useState(false);
  const wrongName = name ? nameProblem(name) : undefined;
  const wrongPhone = phone ? phoneProblem(phone) : undefined;

  const edit = (set: (v: string) => void, value: string) => {
    set(value);
    setDone(undefined);
  };
  const show = (p: Profile | undefined) => {
    setBase(p);
    setName(p?.name ?? '');
    setPhone(p ? formatPhone(p.phone) : '');
  };
  const settle = (result?: 'saved' | 'deleted') => {
    setProblem(undefined);
    setElsewhere(undefined);
    setUnclear(undefined);
    setDone(result);
  };
  const failed = async (action: 'save' | 'delete', e: unknown) => {
    const p = profileProblem(action, toAppError(e), unclear === action);
    if (p.kind === 'conflict') return readAgain();
    if (p.kind === 'unclear') setUnclear(action);
    setProblem(p);
  };
  /** After a conflict: what was typed stays, only the profile it would replace is new. */
  const readAgain = async () => {
    const maybeOwn = unclear !== undefined || !!elsewhere?.maybeOwn;
    settle();
    try {
      const saved = await profile.get(userId);
      setBase(saved);
      setElsewhere({ saved, maybeOwn });
    } catch {
      setElsewhere({ unread: true, maybeOwn });
    }
  };
  const save = useAction(async () => {
    setDone(undefined);
    setConfirming(false);
    try {
      show(await profile.save(userId, { name: name.trim(), phone: parsePhone(phone)! }, base?.revision));
      settle('saved');
      if (isMounted()) onSaved?.();
    } catch (e) {
      await failed('save', e);
    }
  });
  const remove = useAction(async () => {
    setDone(undefined);
    try {
      await profile.remove(userId);
      show(undefined);
      settle('deleted');
      setConfirming(false);
    } catch (e) {
      await failed('delete', e);
    }
  });
  const reread = useAction(readAgain);
  const by = elsewhere?.maybeOwn ? 'somewhere else, or by your last try' : 'somewhere else';
  const busy = save.pending || remove.pending || reread.pending;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save.run();
  };

  return (
    <Card title="Your details">
      <form className="stack" onSubmit={onSubmit}>
        <p className="small muted">Used to fill in who receives your orders. The phone number is not checked.</p>
        <Field label="Name">
          <Input value={name} onChange={(e) => edit(setName, e.target.value)} name="name" autoComplete="name" required disabled={busy} aria-invalid={!!wrongName} />
        </Field>
        <FieldProblem text={wrongName} />
        <Field label="Phone number" hint="e.g. 0901 234 567">
          <Input value={phone} onChange={(e) => edit(setPhone, e.target.value)} name="phone" type="tel" autoComplete="tel" required disabled={busy} aria-invalid={!!wrongPhone} />
        </Field>
        <FieldProblem text={wrongPhone} />
        {problem && <Notice tone={problem.kind === 'unclear' ? 'warn' : 'error'}>{problem.text}</Notice>}
        {elsewhere?.unread && (
          <Notice tone="warn">
            Your details were changed {by}, and could not be read. What you typed is not saved.{' '}
            <Button size="sm" loading={reread.pending} onClick={() => void reread.run()}>
              Read again
            </Button>
          </Notice>
        )}
        {elsewhere && !elsewhere.unread && (
          <Notice tone="warn">
            {elsewhere.saved ? (
              <div className="stack">
                <span>
                  Your details were changed {by}. Saved now: <strong>{elsewhere.saved.name}</strong>, {formatPhone(elsewhere.saved.phone)}. What you typed is not saved.
                </span>
                <div>
                  <Button
                    size="sm"
                    onClick={() => {
                      show(base);
                      settle();
                    }}
                  >
                    Use the saved ones
                  </Button>
                </div>
              </div>
            ) : (
              'Your details were deleted somewhere else. Save to create them again.'
            )}
          </Notice>
        )}
        {done && (
          <div className="notice notice-ok" role="status">
            {done === 'saved' ? 'Saved.' : 'Your details are deleted. You are still signed in; your cart and your work for shops are not affected.'}
          </div>
        )}
        <div className="row">
          <Button type="submit" variant="primary" loading={save.pending} disabled={busy || !!(wrongName || wrongPhone) || !!elsewhere?.unread}>
            {elsewhere ? 'Save mine' : unclear === 'save' ? 'Save again' : 'Save'}
          </Button>
          {(base || unclear === 'delete') &&
            !onSaved &&
            (confirming ? (
              <>
                <Button variant="danger" loading={remove.pending} disabled={busy} onClick={() => void remove.run()}>
                  {unclear === 'delete' ? 'Delete again' : 'Yes, delete my details'}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button disabled={busy} onClick={() => setConfirming(true)}>
                Delete…
              </Button>
            ))}
        </div>
        {confirming && <p className="small muted">Deletes your name and phone number here. Your sign-in stays, and so do your cart and your work for shops.</p>}
      </form>
    </Card>
  );
}
