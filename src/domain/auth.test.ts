import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accountError, afterMe, passwordFailure, sessionView, senderNow, shopperGate, shopperOf, waitText, type AuthState } from './auth';
import { AppError } from './errors';
import { handleProblem, passwordProblem } from './account';

const lan = { userId: 'u1', displayName: 'lan' };
const minh = { userId: 'u2', displayName: 'minh' };
const signedIn: AuthState = { status: 'signedIn', user: lan };
const down = new AppError(503, 'x', [], { code: 'AUTH_UNAVAILABLE' });

describe('session state after /auth/me', () => {
  it('signs in, and keeps the same object for the same user', () => {
    assert.deepEqual(afterMe({ status: 'unknown' }, { kind: 'user', user: lan }), signedIn);
    assert.equal(afterMe(signedIn, { kind: 'user', user: { ...lan } }), signedIn);
    assert.deepEqual(afterMe(signedIn, { kind: 'user', user: minh }), { status: 'signedIn', user: minh });
  });
  it('a 401 while signed in is an expired session that remembers whose pages are open', () => {
    assert.deepEqual(afterMe(signedIn, { kind: 'none' }), { status: 'signedOut', reason: 'expired', heldUser: lan });
    assert.deepEqual(afterMe({ status: 'unknown' }, { kind: 'none' }), { status: 'signedOut', reason: 'none' });
    const left: AuthState = { status: 'signedOut', reason: 'left' };
    assert.equal(afterMe(left, { kind: 'none' }), left);
  });
  it('an outage matters only before the first answer', () => {
    assert.equal(afterMe({ status: 'unknown' }, { kind: 'failed', error: down }).status, 'unavailable');
    assert.equal(afterMe(signedIn, { kind: 'failed', error: down }), signedIn);
  });
});

describe('what the signed-in pages show', () => {
  it('keeps the pages, hidden, only for an expired session', () => {
    assert.deepEqual(sessionView(signedIn), { show: 'pages', pagesOf: lan, hidden: false });
    assert.deepEqual(sessionView({ status: 'signedOut', reason: 'expired', heldUser: lan }), { show: 'signIn', pagesOf: lan, hidden: true });
    for (const reason of ['none', 'left', 'passwordChanged', 'passwordUnknown'] as const) {
      assert.equal(sessionView({ status: 'signedOut', reason, heldUser: lan }).pagesOf, undefined, reason);
    }
  });
  it('an outage offers a retry, not the sign-in form', () => assert.equal(sessionView({ status: 'unavailable', error: down }).show, 'unavailable'));
});

describe('a shopper outside the signed-in pages', () => {
  const expired: AuthState = { status: 'signedOut', reason: 'expired', heldUser: lan };
  it('is sent to the sign-in form only when known to be signed out', () => {
    assert.equal(shopperGate({ status: 'unknown' }), 'wait');
    assert.equal(shopperGate({ status: 'unavailable', error: down }), 'retry');
    assert.equal(shopperGate(signedIn), 'go');
    assert.equal(shopperGate(expired), 'signIn');
    assert.equal(shopperGate({ status: 'signedOut', reason: 'none' }), 'signIn');
  });
  it('has a cart only while signed in; an ended session only reads it', () => {
    assert.deepEqual(shopperOf(signedIn), { userId: 'u1', mayWrite: true });
    assert.deepEqual(shopperOf(expired), { userId: 'u1', mayWrite: false });
    for (const s of [{ status: 'unknown' }, { status: 'unavailable', error: down }, { status: 'signedOut', reason: 'left', heldUser: lan }] as AuthState[]) assert.equal(shopperOf(s), undefined, s.status);
  });
});

describe('who is signed in now, compared with who sent the call', () => {
  it('only the same user may repeat it', () => {
    assert.equal(senderNow('u1', { kind: 'user', user: lan }), 'same');
    assert.equal(senderNow('u1', { kind: 'user', user: minh }), 'other');
    assert.equal(senderNow(undefined, { kind: 'user', user: lan }), 'none');
    assert.equal(senderNow('u1', { kind: 'none' }), 'none');
    assert.equal(senderNow('u1', { kind: 'failed', error: down }), 'unknown');
  });
});

describe('outcome of a failed password change', () => {
  const of = (status: number, code?: string) => passwordFailure(new AppError(status, 'x', [], { code }));
  it('not changed: every answer the contract says so about', () => {
    for (const [s, c] of [[400, 'VALIDATION'], [403, 'CSRF_INVALID'], [409, 'PASSWORD_CHANGE_IN_PROGRESS'], [413, 'PAYLOAD_TOO_LARGE'], [415, undefined], [422, 'CURRENT_PASSWORD_INVALID'], [422, 'PASSWORD_POLICY'], [429, 'RATE_LIMITED'], [503, 'AUTH_UNAVAILABLE']] as const) {
      assert.equal(of(s, c), 'notChanged', `${s} ${c}`);
    }
    assert.equal(of(401, 'UNAUTHENTICATED'), 'notSignedIn');
  });
  it('maybe changed: no answer, or one without a known meaning', () => {
    for (const [s, c] of [[0, undefined], [500, 'INTERNAL_ERROR'], [502, undefined], [503, 'PASSWORD_CHANGE_UNKNOWN'], [503, 'SERVICE_UNAVAILABLE'], [503, undefined], [504, 'GATEWAY_TIMEOUT']] as const) {
      assert.equal(of(s, c), 'unknown', `${s} ${c}`);
    }
  });
});

describe('texts of the account forms', () => {
  it('a refused sign-in always reads the same', () => {
    const text = (m: string) => accountError('signIn', new AppError(401, m, [], { code: 'INVALID_CREDENTIALS' })).message;
    assert.equal(text('a'), text('b'));
  });
  it('says how long to wait', () => {
    assert.match(accountError('signIn', new AppError(429, 'x', [], { code: 'RATE_LIMITED', retryAfterSeconds: 61 })).message, /in 2 minutes/);
    assert.equal(waitText(1), 'in 1 second');
    assert.equal(waitText(undefined), 'later');
  });
  it('an unclear sign-out claims nothing', () => {
    assert.match(accountError('signOut', new AppError(0, 'x')).message, /may still/);
    assert.match(accountError('signOutEverywhere', new AppError(503, 'x')).message, /may still/);
    assert.match(accountError('signOutEverywhere', new AppError(401, 'x', [], { code: 'UNAUTHENTICATED' })).message, /Nothing was signed out/);
  });
  it('a sign-up without an answer says the account may exist', () => assert.match(accountError('signUp', new AppError(503, 'x')).message, /may exist/));
});

describe('account form hints (BR-USR-08, BR-USR-09)', () => {
  it('handle', () => {
    for (const ok of ['lan', 'lan.pho_1-2', 'a'.repeat(64)]) assert.equal(handleProblem(ok), undefined, ok);
    for (const bad of ['', 'ab', 'a'.repeat(65), 'Lan', 'lan pho', 'lần', '090123', '1_2-3']) assert.ok(handleProblem(bad), bad);
  });
  it('password', () => {
    assert.equal(passwordProblem('a'.repeat(12), 'lan'), undefined);
    assert.equal(passwordProblem('a'.repeat(128), 'lan'), undefined);
    assert.ok(passwordProblem('a'.repeat(11), 'lan'));
    assert.ok(passwordProblem('a'.repeat(129), 'lan'));
    assert.ok(passwordProblem('Lan.Pho.Quan1', 'lan.pho.quan1'));
  });
});
