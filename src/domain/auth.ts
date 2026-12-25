import { AppError } from './errors';

// The session as the browser sees it: one for shoppers and staff (BR-USR-14; ADR 0009 and 0010 in oms-workspace). Pure decisions, so they are tested without React.

export interface SessionUser {
  userId: string;
  displayName: string;
}

export type SignedOutReason =
  /** Never signed in here, or nothing to say about it. */
  | 'none'
  /** The session ended by itself (idle, or ended elsewhere); the pages of `heldUser` stay mounted but hidden. */
  | 'expired'
  /** The user signed out, in this tab or another one. */
  | 'left'
  | 'passwordChanged'
  | 'passwordUnknown';

export type AuthState =
  | { status: 'unknown' }
  /** Before the first answer only: later an outage changes nothing. */
  | { status: 'unavailable'; error: AppError }
  | { status: 'signedIn'; user: SessionUser }
  | { status: 'signedOut'; reason: SignedOutReason; heldUser?: SessionUser; othersMayBeSignedIn?: boolean };

/** What `/auth/me` answered. */
export type MeAnswer = { kind: 'user'; user: SessionUser } | { kind: 'none' } | { kind: 'failed'; error: AppError };

export function afterMe(state: AuthState, answer: MeAnswer): AuthState {
  if (answer.kind === 'user') {
    const same = state.status === 'signedIn' && state.user.userId === answer.user.userId && state.user.displayName === answer.user.displayName;
    return same ? state : { status: 'signedIn', user: answer.user };
  }
  if (answer.kind === 'none') {
    if (state.status === 'signedOut') return state;
    return state.status === 'signedIn' ? { status: 'signedOut', reason: 'expired', heldUser: state.user } : { status: 'signedOut', reason: 'none' };
  }
  return state.status === 'unknown' || state.status === 'unavailable' ? { status: 'unavailable', error: answer.error } : state;
}

/**
 * May a call that was not executed be sent again? Only for the user who sent it ("same"): as another user a write would
 * run in the wrong name.
 */
export type SenderNow = 'same' | 'other' | 'none' | 'unknown';

export function senderNow(sentAs: string | undefined, answer: MeAnswer): SenderNow {
  if (answer.kind === 'failed') return 'unknown';
  if (answer.kind === 'none' || sentAs === undefined) return 'none';
  return answer.user.userId === sentAs ? 'same' : 'other';
}

/** What the Seller Centre and the storefront's signed-in pages show. `pagesOf` = whose pages are mounted; `hidden` = kept, under the sign-in form. */
export interface SessionView {
  show: 'loading' | 'unavailable' | 'signIn' | 'pages';
  pagesOf?: SessionUser;
  hidden: boolean;
}

export function sessionView(state: AuthState): SessionView {
  switch (state.status) {
    case 'unknown':
      return { show: 'loading', hidden: false };
    case 'unavailable':
      return { show: 'unavailable', hidden: false };
    case 'signedIn':
      return { show: 'pages', pagesOf: state.user, hidden: false };
    case 'signedOut':
      return { show: 'signIn', pagesOf: state.reason === 'expired' ? state.heldUser : undefined, hidden: true };
  }
}

/** May a shopper do something that needs an account? `wait`: not known yet; `retry`: nobody could say. */
export type ShopperGate = 'wait' | 'retry' | 'signIn' | 'go';

export function shopperGate(state: AuthState): ShopperGate {
  switch (state.status) {
    case 'unknown':
      return 'wait';
    case 'unavailable':
      return 'retry';
    case 'signedOut':
      return 'signIn';
    case 'signedIn':
      return 'go';
  }
}

/** Whose cart and demo orders this browser shows. An ended session only reads: its pages are still mounted, hidden. */
export function shopperOf(state: AuthState): { userId: string; mayWrite: boolean } | undefined {
  if (state.status === 'signedIn') return { userId: state.user.userId, mayWrite: true };
  if (state.status === 'signedOut' && state.reason === 'expired' && state.heldUser) return { userId: state.heldUser.userId, mayWrite: false };
  return undefined;
}

export interface PasswordChange {
  /** False: changed, but the user must sign in again. */
  signedIn: boolean;
  /** False: other browsers may still be signed in. */
  otherSessionsSignedOut: boolean;
}

export const PASSWORD_CHANGE_UNKNOWN = 'PASSWORD_CHANGE_UNKNOWN';

/** Answers that say for certain that the password was not changed and the session is kept. */
const NOT_CHANGED = new Set([
  'VALIDATION',
  'VALIDATION_FAILED',
  'CSRF_INVALID',
  'PASSWORD_CHANGE_IN_PROGRESS',
  'CURRENT_PASSWORD_INVALID',
  'PASSWORD_POLICY',
  'RATE_LIMITED',
  'AUTH_UNAVAILABLE',
]);

/** Everything without a clear answer counts as "maybe changed". */
export function passwordFailure(e: AppError): 'notChanged' | 'notSignedIn' | 'unknown' {
  if (e.status === 401) return 'notSignedIn';
  if ((e.status >= 400 && e.status < 500) || (e.code !== undefined && NOT_CHANGED.has(e.code))) return 'notChanged';
  return 'unknown';
}

export function waitText(seconds: number | undefined): string {
  if (!seconds) return 'later';
  if (seconds < 60) return `in ${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export type AccountAction = 'signIn' | 'signUp' | 'password' | 'signOut' | 'signOutEverywhere';

/** The text for a failed account action. Every credential refusal of a sign-in reads the same (BR-USR-10). */
export function accountError(action: AccountAction, e: AppError): AppError {
  const say = (message: string) => new AppError(e.status, message, e.details, { code: e.code, retryAfterSeconds: e.retryAfterSeconds });
  if (e.code === 'RATE_LIMITED') return say(`Too many attempts. Try again ${waitText(e.retryAfterSeconds)}.`);
  if (e.code === 'CSRF_INVALID') return say('The page is out of date. Reload it and try again.');
  if (action === 'password') {
    if (e.code === 'CURRENT_PASSWORD_INVALID') return say('The current password is not right.');
    if (e.code === 'PASSWORD_CHANGE_IN_PROGRESS') return say('Another password change is running. Wait a moment, then try again.');
    if (e.code === PASSWORD_CHANGE_UNKNOWN) return say('It is not known whether the password was changed.');
    if (e.status === 401) return say('This form was not used: your session had already changed. If you just changed your password, it worked.');
  }
  if (action === 'signOutEverywhere' && e.status === 401) return say('Nothing was signed out: your session had already changed. Try again.');
  if (e.code === 'PASSWORD_POLICY') return say('This password is not allowed: it may be too common, equal to the username, or one you used recently. Choose another one.');
  if (action === 'signIn' && e.status === 401) return say('Invalid username or password.');
  if (action === 'signUp' && e.code === 'HANDLE_TAKEN') return say('This username is taken. If you tried to sign up just now, the account may be yours: try to sign in.');
  if (e.status === 0 || e.status >= 500) {
    if (action === 'signUp') return say('No answer from the server. The account may exist already: try to sign in, or sign up again later.');
    if (action === 'signOut') return say('No clear answer from the server: you may still be signed in. Try again.');
    if (action === 'signOutEverywhere') return say('No clear answer from the server: some browsers may still be signed in. Try again later.');
    if (action === 'signIn') return say(`Cannot sign in right now. Try again ${waitText(e.retryAfterSeconds)}.`);
    return say(`The password was not changed: the service is unavailable. Try again ${waitText(e.retryAfterSeconds)}.`);
  }
  return e;
}
