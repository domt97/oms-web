import { useEffect, useState } from 'react';
import { SessionUnavailable } from '../../../shared/account/SessionUnavailable';
import { SignInForm } from '../../../shared/account/SignInForm';
import { SignUpForm } from '../../../shared/account/SignUpForm';
import { useObservable } from '../../../shared/lib/async';
import { navigate, safeReturnPath, useLocation } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { Loading } from '../../../shared/ui/ui';
import { loginPath, PROFILE_WAIT_MS, signUpPath, whereAfterSignIn } from './afterSignIn';

/** `/login` and `/sign-up`. Whoever is signed in, just now or before, goes on. */
export function SignInPage({ signUp = false }: { signUp?: boolean }) {
  const { auth } = useServices();
  const state = useObservable(auth);
  const { search } = useLocation();
  const next = safeReturnPath(search.get('next'));
  // In memory, not in the URL: a username is personal data.
  const [created, setCreated] = useState<string>();

  if (state.status === 'signedIn') return <AfterSignIn userId={state.user.userId} next={next} />;
  if (state.status === 'unavailable') return <SessionUnavailable error={state.error} />;
  if (state.status !== 'signedOut') return <Loading />;
  if (signUp && created === undefined) return <SignUpForm title="Create your account" signInPath={loginPath(next)} onCreated={setCreated} />;
  return (
    <>
      {search.get('reason') === 'cart' && state.reason === 'none' && (
        <div className="sf-auth" style={{ marginBottom: 0 }}>
          <div className="notice notice-warn">Sign in to add items to your cart.</div>
        </div>
      )}
      <SignInForm
        title="Sign in"
        reason={state.reason === 'expired' ? 'none' : state.reason}
        othersMayBeSignedIn={state.othersMayBeSignedIn}
        initialUsername={created ?? state.heldUser?.displayName ?? ''}
        created={created !== undefined}
        signUpPath={signUpPath(next)}
      />
    </>
  );
}

function AfterSignIn({ userId, next }: { userId: string; next: string }) {
  const { profile } = useServices();
  useEffect(() => {
    let settled = false;
    const go = (answer: Parameters<typeof whereAfterSignIn>[0]) => {
      if (settled) return;
      settled = true;
      navigate(whereAfterSignIn(answer, next), { replace: true });
    };
    const timer = setTimeout(() => go('unknown'), PROFILE_WAIT_MS);
    profile.get(userId).then(
      (p) => go(p ? 'exists' : 'none'),
      () => go('unknown'),
    );
    return () => {
      settled = true;
      clearTimeout(timer);
    };
  }, [profile, userId, next]);
  return <Loading />;
}
