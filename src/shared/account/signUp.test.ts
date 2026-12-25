import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AuthPort } from '../../ports';
import { signUpAndIn } from './signUp';

function fake(fails: { signUp?: boolean; login?: boolean }) {
  const calls: string[] = [];
  const step = (name: 'signUp' | 'login') => async (u: string, p: string) => {
    calls.push(`${name} ${u} ${p}`);
    if (fails[name]) throw new Error(name);
  };
  return { calls, auth: { signUp: step('signUp'), login: step('login') } as unknown as Pick<AuthPort, 'signUp' | 'login'> };
}

describe('sign up', () => {
  it('signs in with the same name and password', async () => {
    const t = fake({});
    assert.equal(await signUpAndIn(t.auth, 'lan', 'p'), 'signedIn');
    assert.deepEqual(t.calls, ['signUp lan p', 'login lan p']);
  });
  it('says that the account exists when only the sign-in failed', async () => assert.equal(await signUpAndIn(fake({ login: true }).auth, 'lan', 'p'), 'created'));
  it('a refused sign-up is an error, and nobody is signed in', async () => {
    const t = fake({ signUp: true });
    await assert.rejects(signUpAndIn(t.auth, 'lan', 'p'), /signUp/);
    assert.equal(t.calls.length, 1);
  });
});
