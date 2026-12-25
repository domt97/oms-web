// Form hints for accounts, of staff and customers alike. The server decides (BR-USR-08, BR-USR-09); common and recently used passwords are only
// known there.

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 64;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const HANDLE_RE = /^[a-z0-9._-]+$/;

/** For a new handle only: an older one may have no letter and must still sign in (BR-USR-08). */
export function handleProblem(handle: string): string | undefined {
  if (handle.length < HANDLE_MIN || handle.length > HANDLE_MAX) return `Use ${HANDLE_MIN} to ${HANDLE_MAX} characters.`;
  if (!HANDLE_RE.test(handle)) return 'Use only a–z, 0–9, dot, underscore and hyphen (no capitals or spaces).';
  if (!/[a-z]/.test(handle)) return 'Use at least one letter.';
  return undefined;
}

const lowerAscii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function passwordProblem(password: string, handle: string): string | undefined {
  const length = [...password].length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) return `Use ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`;
  if (lowerAscii(password) === lowerAscii(handle)) return 'The password must differ from the username.';
  return undefined;
}
