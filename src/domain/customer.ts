import type { AppError } from './errors';

/** The customer's own profile (BR-USR-15). It exists once it is saved. */
export interface Profile {
  customerId: string;
  name: string;
  /** E.164, e.g. +84901234567. */
  phone: string;
  /** Opaque: which version of the profile this is. */
  revision: string;
}

export type ProfileDetails = Pick<Profile, 'name' | 'phone'>;

export const NAME_MAX = 255;

export function nameProblem(name: string): string | undefined {
  if (!name.trim()) return 'Enter your name.';
  // Counted in code points, as customer-service does. A half of a surrogate pair or a NUL cannot be stored.
  if ([...name].length > NAME_MAX) return `Use at most ${NAME_MAX} characters.`;
  if (/\p{Surrogate}/u.test(name) || name.includes('\u0000')) return 'The name has a character that cannot be saved.';
  return undefined;
}

/** The country whose national numbers are understood. One for now; the services take any country (BR-MER-01). */
const COUNTRY = { code: '84', trunk: '0', national: /^\d{9,10}$/ };
const E164_RE = /^\+[1-9]\d{7,14}$/;

/** A typed phone number in international form, or undefined when it is none. */
export function parsePhone(typed: string): string | undefined {
  let n = typed.replace(/[\s.()-]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  if (n.startsWith(COUNTRY.trunk) && COUNTRY.national.test(n.slice(1))) n = `+${COUNTRY.code}${n.slice(1)}`;
  else if (n.startsWith(COUNTRY.code) && COUNTRY.national.test(n.slice(COUNTRY.code.length))) n = `+${n}`;
  // "+84 0901…": the national 0 does not belong there.
  if (n.startsWith(`+${COUNTRY.code}${COUNTRY.trunk}`)) n = `+${COUNTRY.code}${n.slice(4)}`;
  if (n.startsWith(`+${COUNTRY.code}`) && !COUNTRY.national.test(n.slice(3))) return undefined;
  return E164_RE.test(n) ? n : undefined;
}

export function phoneProblem(typed: string): string | undefined {
  return parsePhone(typed) ? undefined : 'Enter a phone number, e.g. 0901 234 567, or with the country code: +84…';
}

/** For display and forms: national form for the own country. */
export function formatPhone(phone: string): string {
  if (!phone.startsWith(`+${COUNTRY.code}`)) return phone;
  const n = COUNTRY.trunk + phone.slice(3);
  return n.length === 10 ? `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}` : `${n.slice(0, 3)} ${n.slice(3, 7)} ${n.slice(7)}`;
}

export const SIGNED_IN_USER_CHANGED = 'SIGNED_IN_USER_CHANGED';
export const PROFILE_NOT_FOUND = 'CUSTOMER_PROFILE_NOT_FOUND';

export interface ProfileProblem {
  /**
   * `conflict`: changed or deleted elsewhere, read it again. `unclear`: maybe done; the same again is safe. `refused`:
   * this try did nothing.
   */
  kind: 'conflict' | 'unclear' | 'refused';
  text: string;
}

/**
 * What a failed call means for the page. `afterUnclear`: an earlier try has no known result yet, so a refusal speaks
 * for the last one only.
 */
export function profileProblem(action: 'save' | 'delete', e: AppError, afterUnclear = false): ProfileProblem {
  const did = action === 'save' ? 'saved' : 'deleted';
  if (action === 'save' && (e.code === 'PROFILE_CHANGED' || e.code === PROFILE_NOT_FOUND)) return { kind: 'conflict', text: 'Your profile was changed somewhere else.' };
  const nothing = afterUnclear ? `This try was not ${did}; it is still not known whether the one before was.` : `Nothing was ${did}.`;
  const refused = (why: string, then = '') => ({ kind: 'refused' as const, text: [why, nothing, then].filter(Boolean).join(' ') });
  if (e.code === SIGNED_IN_USER_CHANGED) return refused('Someone else has signed in in this browser.');
  if (e.code === 'CSRF_INVALID') return refused('The page is out of date.', 'Reload it and try again.');
  if (e.code === 'AUTH_UNAVAILABLE') return refused('The service is busy.', 'Try again in a moment.');
  if (e.status === 401) return refused('You were not signed in any more.', 'Try again.');
  if (e.status >= 400 && e.status < 500) return refused([e.message, ...e.details].map((t) => t.replace(/([^.!?])$/, '$1.')).join(' '));
  // Everything without a clear answer may have been done.
  return { kind: 'unclear', text: `It is not known whether it was ${did}. ${action === 'save' ? 'Save' : 'Delete'} again: that is safe.` };
}

/** The text for a profile that could not be shown. */
export function profileLoadError(e: AppError): string {
  if (e.code === SIGNED_IN_USER_CHANGED) return 'Someone else has signed in in this browser. Reload the page.';
  return e.message;
}
