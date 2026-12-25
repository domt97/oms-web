import { isUnder } from '../../../shared/lib/paths';

export const ACCOUNT = '/account';

export const loginPath = (next: string, reason?: 'cart') => `/login?next=${encodeURIComponent(next)}${reason ? `&reason=${reason}` : ''}`;
export const signUpPath = (next: string) => `/sign-up?next=${encodeURIComponent(next)}`;

/** Longer than this nobody waits for the profile. */
export const PROFILE_WAIT_MS = 3_000;

/**
 * Somebody without a profile meets its form first, and may skip it; an answer that is missing or late never holds up the
 * shopping. `next` has passed `safeReturnPath`.
 */
export function whereAfterSignIn(profile: 'none' | 'exists' | 'unknown', next: string): string {
  if (profile !== 'none') return next;
  return `${ACCOUNT}?welcome=1&next=${encodeURIComponent(isUnder(next.split('?')[0], ACCOUNT) ? '/' : next)}`;
}
