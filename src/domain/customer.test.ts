import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatPhone, nameProblem, parsePhone, phoneProblem, profileLoadError, profileProblem } from './customer';
import { AppError } from './errors';

describe('phone number (BR-USR-15, BR-MER-01)', () => {
  it('reads the ways people type one', () => {
    for (const typed of ['0901234567', '0901 234 567', '090.123.4567', '(090) 123-4567', '+84901234567', '+84 0901 234 567', '84901234567', '0084901234567', '0084 0901 234 567']) {
      assert.equal(parsePhone(typed), '+84901234567', typed);
    }
    assert.equal(parsePhone('02812345678'), '+842812345678'); // a landline has one digit more
    assert.equal(parsePhone('+65 6123 4567'), '+6561234567'); // another country, as it is
    assert.equal(parsePhone('0065 6123 4567'), '+6561234567');
  });
  it('refuses what is none', () => {
    for (const typed of ['', '12345', '0901', '901234567', '090123456789012', '+0123456789', '+84 90', '+8490123456789', '0901x234567', '+1234567890123456', '++84901234567']) {
      assert.equal(parsePhone(typed), undefined, typed);
      assert.ok(phoneProblem(typed), typed);
    }
  });
  it('shows the own country in its national form, and reads that back', () => {
    assert.equal(formatPhone('+84901234567'), '0901 234 567');
    assert.equal(formatPhone('+6561234567'), '+6561234567');
    for (const p of ['+84901234567', '+842812345678', '+6561234567']) assert.equal(parsePhone(formatPhone(p)), p);
  });
});

describe('name', () => {
  it('counts code points, and refuses what cannot be stored', () => {
    assert.equal(nameProblem('Lần Phạm'), undefined);
    assert.equal(nameProblem('😀'.repeat(255)), undefined);
    for (const bad of ['', '   ', 'a'.repeat(256), 'a\uD800', 'a\u0000']) assert.ok(nameProblem(bad));
  });
});

describe('a failed profile call', () => {
  const err = (status: number, code?: string, outcomeUnknown = false) => new AppError(status, 'server text', [], { code, outcomeUnknown });
  it('changed or deleted elsewhere: read again', () => {
    assert.equal(profileProblem('save', err(409, 'PROFILE_CHANGED')).kind, 'conflict');
    assert.equal(profileProblem('save', err(404, 'CUSTOMER_PROFILE_NOT_FOUND')).kind, 'conflict');
  });
  it('without a clear answer it claims nothing', () => {
    for (const e of [err(0, undefined, true), err(500, 'INTERNAL_ERROR', true), err(503, 'CUSTOMER_BUSY', true), err(504, undefined, true), err(502)]) {
      for (const action of ['save', 'delete'] as const) {
        const p = profileProblem(action, e);
        assert.equal(p.kind, 'unclear');
        assert.doesNotMatch(p.text, /Nothing was/);
      }
    }
  });
  it('a refusal says that nothing was done', () => {
    for (const e of [err(400, 'VALIDATION'), err(401), err(403, 'CSRF_INVALID'), err(409, 'SIGNED_IN_USER_CHANGED'), err(503, 'AUTH_UNAVAILABLE')]) {
      assert.equal(profileProblem('save', e).kind, 'refused');
      assert.match(profileProblem('save', e).text, /Nothing was saved\./);
      assert.match(profileProblem('delete', e).text, /Nothing was deleted\./);
    }
  });
  it('shows the reasons of a 400', () =>
    assert.equal(profileProblem('save', new AppError(400, 'Validation failed', ['phone: must be E.164'])).text, 'Validation failed. phone: must be E.164. Nothing was saved.'));
  it('after an unclear try, a refusal speaks for the last try only', () => {
    const p = profileProblem('save', err(503, 'AUTH_UNAVAILABLE'), true);
    assert.doesNotMatch(p.text, /Nothing was saved/);
    assert.match(p.text, /still not known/);
  });
  it('loading: another user is not reported as a failed save', () => {
    assert.doesNotMatch(profileLoadError(err(409, 'SIGNED_IN_USER_CHANGED')), /saved/);
    assert.equal(profileLoadError(err(503)), 'server text');
  });
});
