import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AppError } from '../domain/errors';
import { createHttpClient } from './http/client';
import { createInvitationAdapter, createMemberAdapter } from './http/stores/membersService';

function setup(status: number, body: unknown) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method} ${input}${init?.body ? ` ${init.body}` : ''}`);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  const http = createHttpClient({ fetchImpl });
  return { calls, members: createMemberAdapter(http), invitations: createInvitationAdapter(http) };
}
const M = '/v1/store/merchants/m1';
const CODE = 'c'.repeat(43);

describe('members and invitations', () => {
  it('lists, edits with the version, removes', async () => {
    const dto = { memberId: 'a', userId: 'u', role: 'STAFF', storeIds: ['s1'], status: 'ACTIVE', version: 3 };
    const t = setup(200, { ...dto, items: [dto], nextAfter: 'n' });
    assert.deepEqual(await t.members.list('m1', 'x'), { items: [{ memberId: 'a', userId: 'u', role: 'STAFF', storeIds: ['s1'], version: 3 }], next: 'n' });
    await t.members.edit('m1', 'a', { role: 'MANAGER', storeIds: ['s1', 's2'], version: 3 });
    await t.members.remove('m1', 'a');
    assert.deepEqual(t.calls, [`GET ${M}/members?pageSize=50&after=x`, `PUT ${M}/members/a {"role":"MANAGER","storeIds":["s1","s2"],"version":3}`, `POST ${M}/members/a/remove`]);
  });
  it('invites, lists, revokes', async () => {
    const t = setup(200, { invitationId: 'i', code: CODE, expiresAt: 'e', items: [], nextAfter: null });
    assert.deepEqual(await t.invitations.create('m1', 'STAFF', ['s1']), { invitationId: 'i', code: CODE, expiresAt: 'e' });
    assert.deepEqual(await t.invitations.list('m1'), { items: [], next: undefined });
    await t.invitations.revoke('m1', 'i');
    assert.deepEqual(t.calls, [`POST ${M}/invitations {"role":"STAFF","storeIds":["s1"]}`, `GET ${M}/invitations?pageSize=50`, `POST ${M}/invitations/i/revoke`]);
  });
  it('the code goes in the body only, never in the URL or an error', async (test) => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => test.mock.method(console, m, () => {}));
    const t = setup(200, { merchantId: 'm9', role: 'STAFF', storeIds: [] });
    assert.deepEqual(await t.invitations.accept(CODE), { merchantId: 'm9' });
    assert.deepEqual(t.calls, [`POST /v1/store/invitations/accept {"code":"${CODE}"}`]);
    await assert.rejects(setup(500, { error: CODE }).invitations.accept(CODE), (e: AppError) => !e.message.includes(CODE) && e.outcomeUnknown);
    assert.equal(logs.reduce((n, l) => n + l.mock.callCount(), 0), 0);
  });
});
