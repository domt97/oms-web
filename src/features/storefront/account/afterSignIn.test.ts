import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loginPath, signUpPath, whereAfterSignIn } from './afterSignIn';

describe('where a shopper goes after signing in', () => {
  it('without a profile: its form first, which leads on', () => assert.equal(whereAfterSignIn('none', '/checkout'), '/account?welcome=1&next=%2Fcheckout'));
  it('with a profile, or without an answer: straight on', () => {
    assert.equal(whereAfterSignIn('exists', '/checkout'), '/checkout');
    assert.equal(whereAfterSignIn('unknown', '/checkout'), '/checkout');
  });
  it('the form never leads to itself', () => assert.equal(whereAfterSignIn('none', '/account?welcome=1'), '/account?welcome=1&next=%2F'));
  it('links carry the page to come back to', () => {
    assert.equal(loginPath('/search?q=trà', 'cart'), '/login?next=%2Fsearch%3Fq%3Dtr%C3%A0&reason=cart');
    assert.equal(signUpPath('/cart'), '/sign-up?next=%2Fcart');
  });
});
