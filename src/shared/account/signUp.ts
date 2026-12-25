import type { AuthPort } from '../../ports';

/** `created`: the account exists, only the sign-in after it failed. A failed sign-up rejects. */
export async function signUpAndIn(auth: Pick<AuthPort, 'signUp' | 'login'>, username: string, password: string): Promise<'signedIn' | 'created'> {
  await auth.signUp(username, password);
  try {
    await auth.login(username, password);
    return 'signedIn';
  } catch {
    return 'created';
  }
}
