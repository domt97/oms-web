import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AppError } from './errors';
import { canHandle, grantProblem, invitationAcceptor, invitationError, isInvitationCode, memberChangedText, newestFirst, noClearAnswer, removeMember, sortMembers, type Invitation, type Member } from './members';
import { accessTo, can, type Membership, type StaffAction, type StaffRole } from './membership';

const roles: StaffRole[] = ['OWNER', 'MANAGER', 'STAFF'];
const member = (memberId: string, role: StaffRole, userId = memberId): Member => ({ memberId, userId, role, storeIds: ['s1'], version: 0 });
const mine = (...ids: string[]): Membership[] => ids.map((merchantId) => ({ memberId: 'x', merchantId, merchantName: merchantId, role: 'STAFF' }));
const fail = (e: AppError) => () => Promise.reject(e);
const conflict = (code: string) => new AppError(409, 'server text', [], { code });
const noAnswer = new AppError(0, 'x', [], { outcomeUnknown: true });

describe('roles (BR-USR-06)', () => {
  it('who may do what', () => {
    const table: Record<StaffAction, StaffRole[]> = {
      createStore: ['OWNER'], manageStore: ['OWNER', 'MANAGER'], manageCatalog: ['OWNER', 'MANAGER'], adjustStock: ['OWNER', 'MANAGER'],
      manageMembers: ['OWNER', 'MANAGER'], grantManager: ['OWNER'], grantNoStore: ['OWNER'],
    };
    for (const [action, allowed] of Object.entries(table)) assert.deepEqual(roles.filter((r) => can(r, action as StaffAction)), allowed, action);
  });
  it('without a role: loading, not a member, or left to the server', () => {
    assert.equal(accessTo('manageStore', { loaded: false, failed: false }), 'loading');
    assert.equal(accessTo('manageStore', { loaded: true, failed: false }), 'no');
    assert.equal(accessTo('manageStore', { loaded: false, failed: true }), 'yes');
    assert.equal(accessTo('manageStore', { role: 'STAFF', loaded: false, failed: true }), 'no');
  });
  it('nobody handles itself or the owner; a manager handles staff only', () => {
    const all = [member('o', 'OWNER'), member('m', 'MANAGER'), member('m2', 'MANAGER'), member('s', 'STAFF')];
    const handled = (role: StaffRole, memberId: string) => all.filter((x) => canHandle({ role, memberId }, x)).map((x) => x.memberId);
    assert.deepEqual([handled('OWNER', 'o'), handled('MANAGER', 'm'), handled('STAFF', 's')], [['m', 'm2', 's'], ['s'], []]);
  });
  it('stores: at most 100, and a manager gives at least one', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
    assert.deepEqual([grantProblem('OWNER', []), grantProblem('OWNER', many(100)), grantProblem('MANAGER', many(1))], [undefined, undefined, undefined]);
    assert.match(grantProblem('MANAGER', []) ?? '', /at least one/);
    assert.match(grantProblem('OWNER', many(101)) ?? '', /at most 100/);
  });
});

describe('accepting an invitation', () => {
  /** Each send and each read of the merchants takes the next answer; `reads` counts the reads. */
  function setup(sends: Array<AppError | string>, mines: Array<string[] | 'fails' | 'more'>) {
    const t = { reads: 0, accept: undefined as unknown as (code: string) => Promise<{ merchantId: string }> };
    t.accept = invitationAcceptor(
      async () => {
        const s = sends.shift()!;
        if (typeof s === 'string') return { merchantId: s };
        throw s;
      },
      async () => {
        t.reads++;
        const m = mines.shift()!;
        if (m === 'fails') throw new AppError(503, 'x');
        return m === 'more' ? { items: mine('m1'), next: 'n' } : { items: mine(...m) };
      },
    );
    return t;
  }
  const used = conflict('INVITATION_USED');
  it('checks the shape of a code', () => {
    assert.equal(isInvitationCode('aB3_-'.repeat(8) + 'xyz'), true);
    for (const bad of ['', 'short', 'a'.repeat(44), 'a'.repeat(42) + ' ', 'a'.repeat(42) + '=']) assert.equal(isInvitationCode(bad), false);
  });
  it('success', async () => {
    assert.deepEqual(await setup(['m9'], [[]]).accept('A'), { merchantId: 'm9' });
  });
  it('used, or no answer, but the merchant is there now: it worked', async () => {
    for (const e of [used, noAnswer]) assert.deepEqual(await setup([e], [['m1'], ['m1', 'm9']]).accept('A'), { merchantId: 'm9' });
  });
  it('used by someone else, or the merchants are not all known', async () => {
    await assert.rejects(setup([used], [['m1'], ['m1']]).accept('A'), /already been used/);
    for (const before of ['fails', 'more'] as const) {
      const t = setup([used], [before]);
      await assert.rejects(t.accept('A'), /already been used/);
      assert.equal(t.reads, 1);
    }
    await assert.rejects(setup([noAnswer], [['m1'], 'fails']).accept('A'), /safely try again/);
  });
  it('the same code again after an unclear try keeps the first list', async () => {
    const t = setup([noAnswer, used], [['m1'], 'fails', ['m1', 'm9']]);
    await assert.rejects(t.accept('A'), /safely try again/);
    assert.deepEqual(await t.accept('A'), { merchantId: 'm9' });
  });
  it('another code starts from a fresh list: an earlier join is not taken for this one', async () => {
    const t = setup([noAnswer, used], [['m1'], 'fails', ['m1', 'm9'], ['m1', 'm9']]);
    await assert.rejects(t.accept('A'), /safely try again/);
    await assert.rejects(t.accept('B'), /already been used/);
  });
  it('after a clear refusal the same code starts afresh too', async () => {
    const t = setup([new AppError(503, 'busy', [], { code: 'MEMBER_BUSY' }), used], [['m1'], ['m1', 'm2'], ['m1', 'm2']]);
    await assert.rejects(t.accept('A'), /busy/);
    await assert.rejects(t.accept('A'), /already been used/);
  });
  it('used by someone else is clear too: a merchant registered meanwhile is not taken for this code', async () => {
    const t = setup([used, used], [['m1'], ['m1'], ['m1', 'm2'], ['m1', 'm2']]);
    await assert.rejects(t.accept('A'), /already been used/);
    await assert.rejects(t.accept('A'), /already been used/);
  });
  it('every other refusal has its own text and is not looked into', async () => {
    const cases: Array<[AppError, RegExp]> = [
      [conflict('INVITATION_INVALID'), /no longer give/],
      [conflict('ALREADY_MEMBER'), /already work/],
      [new AppError(400, 'x'), /not an invitation code/],
      [new AppError(404, 'x'), /unknown, revoked or older/],
      [new AppError(503, 'busy text', [], { code: 'MEMBER_BUSY' }), /busy text/],
    ];
    for (const [e, text] of cases) {
      const t = setup([e], [['m1']]);
      await assert.rejects(t.accept('A'), text);
      assert.equal(t.reads, 1);
    }
  });
});

describe('removing a member', () => {
  const list = (complete: boolean, ...items: Member[]) => async () => ({ complete, items });
  it('done, or gone after a lost answer or a 404', async () => {
    assert.equal(await removeMember('s', async () => {}, list(true)), 'removed');
    for (const e of [noAnswer, new AppError(404, 'x')]) assert.equal(await removeMember('s', fail(e), list(true, member('o', 'OWNER'))), 'gone');
  });
  it('not gone, or not sure: the failure is shown', async () => {
    await assert.rejects(removeMember('s', fail(noAnswer), list(true, member('s', 'STAFF'))), /safely try again/);
    await assert.rejects(removeMember('s', fail(noAnswer), list(false)), /safely try again/);
    await assert.rejects(removeMember('s', fail(new AppError(403, 'no')), list(true)), /no/);
  });
});

it('texts for invitations', () => {
  assert.match(invitationError('create', noAnswer).message, /nobody has its code/);
  assert.match(invitationError('create', noAnswer, false).message, /also if the list below does not show it/);
  assert.match(memberChangedText(false), /Someone else/);
  assert.doesNotMatch(memberChangedText(true), /not saved|Someone else/);
  assert.match(invitationError('revoke', conflict('INVITATION_USED')).message, /is a member now/);
  assert.match(invitationError('revoke', noAnswer).message, /safely try again/);
  const other = new AppError(403, 'x');
  assert.equal(noClearAnswer(other), other);
});

it('lists are sorted: owner first, newest invitation first', () => {
  assert.deepEqual(sortMembers([member('b', 'STAFF'), member('a', 'STAFF'), member('m', 'MANAGER'), member('o', 'OWNER')]).map((m) => m.memberId), ['o', 'm', 'a', 'b']);
  const at = (createdAt: string) => ({ createdAt }) as Invitation;
  assert.deepEqual(newestFirst([at('2026-12-01T00:00:00Z'), at('2026-12-03T00:00:00Z')]).map((i) => i.createdAt), ['2026-12-03T00:00:00Z', '2026-12-01T00:00:00Z']);
});
