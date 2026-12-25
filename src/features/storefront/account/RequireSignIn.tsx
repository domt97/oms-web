import type { ReactNode } from 'react';
import { sessionView, type SessionUser } from '../../../domain/auth';
import { SessionUnavailable } from '../../../shared/account/SessionUnavailable';
import { SignInForm } from '../../../shared/account/SignInForm';
import { useObservable } from '../../../shared/lib/async';
import { Redirect, useLocation } from '../../../shared/lib/router';
import { useServices } from '../../../shared/lib/services';
import { ButtonLink, Empty, Loading } from '../../../shared/ui/ui';
import { loginPath, signUpPath } from './afterSignIn';

/** BR-USR-02: cart and orders need a customer account. UX guard only — the server must enforce it. */
export function RequireSignIn({ children, what }: { children: (user: SessionUser) => ReactNode; what: string }) {
  const { auth } = useServices();
  const state = useObservable(auth);
  const { path } = useLocation();
  const view = sessionView(state);
  return (
    <>
      {view.show === 'loading' && <Loading />}
      {state.status === 'unavailable' && <SessionUnavailable error={state.error} />}
      {state.status === 'signedOut' &&
        (state.reason === 'expired' ? (
          <SignInForm title="Sign in" reason="expired" initialUsername={state.heldUser?.displayName ?? ''} created={false} signUpPath={signUpPath(path)} />
        ) : state.reason === 'passwordChanged' || state.reason === 'passwordUnknown' ? (
          <Redirect to={loginPath(path)} /> // its form says which password to use
        ) : (
          <Empty>
            <div className="stack" style={{ alignItems: 'center' }}>
              <span>{state.reason === 'left' ? 'You are signed out.' : `Sign in to see ${what}.`}</span>
              <ButtonLink to={loginPath(path)} variant="primary">
                Sign in
              </ButtonLink>
            </div>
          </Empty>
        ))}
      {/* Expired: the page stays mounted, unseen, so a half-filled form survives for the same user. */}
      {view.pagesOf && (
        <div key={view.pagesOf.userId} hidden={view.hidden} inert={view.hidden}>
          {children(view.pagesOf)}
        </div>
      )}
    </>
  );
}
