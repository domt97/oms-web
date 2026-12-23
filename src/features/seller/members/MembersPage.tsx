import { useState, type FormEvent, type ReactNode } from 'react';
import { toAppError } from '../../../domain/errors';
import {
  canHandle,
  grantProblem,
  INVITATION_STATUS_LABEL,
  invitationError,
  memberChangedText,
  newestFirst,
  noClearAnswer,
  removeMember,
  ROLE_LABEL,
  sortMembers,
  type GrantedRole,
  type Invitation,
  type Member,
  type NewInvitation,
} from '../../../domain/members';
import { can, type Membership } from '../../../domain/membership';
import { useAction, useAsync, type AsyncState } from '../../../shared/lib/async';
import { formatDateTime, shortId } from '../../../shared/lib/format';
import { loadAllPages } from '../../../shared/lib/keyset';
import { useServices } from '../../../shared/lib/services';
import { Badge, Button, Card, Empty, ErrorBox, Field, IdChip, Loading, Notice, PageHeader, Select, Tabs } from '../../../shared/ui/ui';
import { useMemberships, useMerchant } from '../membership';
import { merchantBase } from '../paths';
import { StorePicker } from './StorePicker';

type AllPages<T> = { items: T[]; complete: boolean };

/** Members and invitations of a merchant (BR-MER-07, BR-MER-10), as far as the user's role lets them see. */
export function MembersPage({ merchantId }: { merchantId: string }) {
  const { membership } = useMerchant();
  const [tab, setTab] = useState<'members' | 'invitations'>('members');
  // Kept here, so that changing the tab does not lose a code that can never be shown again.
  const [created, setCreated] = useState<NewInvitation>();
  // Here too: a second create during the first one would replace its code.
  const [creating, setCreating] = useState(false);
  const mine = useMemberships();
  if (!membership)
    return mine.error ? (
      <div className="stack">
        <ErrorBox error={mine.error} title="Could not load your role in this merchant" />
        <div>
          <Button onClick={mine.reload}>Try again</Button>
        </div>
      </div>
    ) : (
      <Loading />
    );
  return (
    <>
      <PageHeader crumbs={[{ to: merchantBase(merchantId), label: membership.merchantName }, { label: 'Members' }]} title="Members" sub="Who works for this merchant, and in which stores." />
      <Tabs
        tabs={[
          { id: 'members', label: 'Members' },
          { id: 'invitations', label: 'Invitations' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="stack">
        {created && <NewCode key={created.invitationId} invitation={created} onDone={() => setCreated(undefined)} />}
        {tab === 'members' ? <Members merchantId={merchantId} me={membership} /> : <Invitations merchantId={merchantId} me={membership} codeShown={created !== undefined} creating={creating} onCreating={setCreating} onCreated={setCreated} onRevoked={(id) => setCreated((now) => (now?.invitationId === id ? undefined : now))} />}
      </div>
    </>
  );
}

function NewCode({ invitation, onDone }: { invitation: NewInvitation; onDone: () => void }) {
  const [copied, setCopied] = useState<'yes' | 'failed'>();
  return (
    <Card title="Invitation code">
      <div className="stack">
        <Notice tone="warn">Copy the code now: it is not shown again. Give it only to the person you invite, whoever has it can use it once.</Notice>
        <code className="mono" style={{ overflowWrap: 'anywhere' }}>
          {invitation.code}
        </code>
        <p className="small muted">
          Valid until {formatDateTime(invitation.expiresAt)}. They sign up or sign in to the Seller Centre, open “Accept an invitation” and paste it.
        </p>
        <div className="row">
          <Button
            variant="primary"
            onClick={() => {
              const writing = navigator.clipboard?.writeText(invitation.code) ?? Promise.reject(new Error('no clipboard'));
              writing.then(() => setCopied('yes'), () => setCopied('failed'));
            }}
          >
            Copy the code
          </Button>
          <Button onClick={onDone}>Done, hide it</Button>
          <span className="small" role="status">
            {copied === 'yes' && 'Copied.'}
            {copied === 'failed' && 'Could not copy: select the code and copy it yourself.'}
          </span>
        </div>
      </div>
    </Card>
  );
}

function List<T>({ state, empty, children }: { state: AsyncState<AllPages<T>>; empty: string; children: (items: T[]) => ReactNode }) {
  return (
    <>
      {state.error && (
        <div className="card-body stack">
          <ErrorBox error={state.error} title="Could not load the list" />
          <div>
            <Button onClick={state.reload}>Try again</Button>
          </div>
        </div>
      )}
      {!state.data && !state.error && (
        <div className="card-body">
          <Loading />
        </div>
      )}
      {state.data?.items.length === 0 && <Empty>{empty}</Empty>}
      {state.data && state.data.items.length > 0 && <div className="table-wrap">{children(state.data.items)}</div>}
      {state.data && !state.data.complete && (
        <div className="card-body">
          <Notice tone="warn">The list is longer than what is shown here ({state.data.items.length}).</Notice>
        </div>
      )}
    </>
  );
}

function StoreNames({ ids }: { ids: string[] }) {
  const { stores } = useMerchant();
  if (ids.length === 0) return <span className="muted">No store yet</span>;
  const names = ids.slice(0, 5).map((id) => stores.items.find((s) => s.id === id)?.name ?? `Store ${shortId(id)}`);
  return (
    <>
      {names.join(', ')}
      {ids.length > names.length && ` and ${ids.length - names.length} more`}
    </>
  );
}

function Members({ merchantId, me }: { merchantId: string; me: Membership }) {
  const { members } = useServices();
  const readAll = () => loadAllPages((after) => members.list(merchantId, after));
  const all = useAsync(readAll, [members, merchantId]);
  // The version the user started from; `unclear`: a save got no clear answer.
  const [editing, setEditing] = useState<{ memberId: string; version: number; unclear?: boolean }>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn'; text: string }>();
  const remove = useAction((m: Member) => removeMember(m.memberId, () => members.remove(merchantId, m.memberId), readAll));
  const target = all.data?.items.find((m) => m.memberId === editing?.memberId);

  const onRemove = async (m: Member) => {
    if (!window.confirm(`Remove this ${ROLE_LABEL[m.role].toLowerCase()} from the merchant? They lose access to all its stores.`)) return;
    setMessage(undefined);
    const done = await remove.run(m);
    if (done) {
      setMessage({ tone: 'ok', text: done === 'removed' ? 'The member was removed.' : 'This person is no longer in your list of members.' });
      if (editing?.memberId === m.memberId) setEditing(undefined);
    }
    all.reload();
  };

  return (
    <>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <ErrorBox error={remove.error} title={remove.error && 'Could not remove the member'} />
      {editing && all.data?.complete && !target && <Notice tone="warn">The member you were editing is no longer in your list. <Button size="sm" onClick={() => setEditing(undefined)}>Hide</Button></Notice>}
      {editing && target && target.version !== editing.version && <Notice tone="warn">{memberChangedText(editing.unclear === true)} The latest version is shown.</Notice>}
      {target && canHandle(me, target) && (
        // Keyed by version: a change by someone else brings a fresh form.
        <EditMember
          key={`${target.memberId} ${target.version}`}
          merchantId={merchantId}
          me={me}
          member={target}
          unclear={editing?.unclear === true}
          onUnclear={() => setEditing((now) => now && { ...now, unclear: true })}
          onSaving={setSaving}
          onClose={() => {
            if (editing?.unclear) all.reload();
            setEditing(undefined);
          }}
          onSaved={() => {
            setEditing(undefined);
            setMessage({ tone: 'ok', text: 'The member was saved.' });
            all.reload();
          }}
          onChanged={all.reload}
        />
      )}
      <Card title="Members" pad={false}>
        <List state={all} empty="No members.">
          {(items) => (
            <table>
              <thead>
                <tr>
                  <th>User ID</th>
                  <th>Role</th>
                  <th>Stores</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sortMembers(items).map((m) => (
                  <tr key={m.memberId}>
                    <td>
                      <IdChip id={m.userId} /> {m.memberId === me.memberId && <strong>You</strong>}
                    </td>
                    <td>
                      <Badge>{ROLE_LABEL[m.role]}</Badge>
                    </td>
                    <td>{m.role === 'OWNER' ? 'All stores' : <StoreNames ids={m.storeIds} />}</td>
                    <td className="right">
                      {canHandle(me, m) && (
                        <span className="row" style={{ justifyContent: 'flex-end' }}>
                          <Button
                            size="sm"
                            disabled={saving}
                            onClick={() => {
                              setMessage(undefined);
                              remove.reset();
                              // An unclear save is remembered for its member; leaving it shows what was saved.
                              if (editing?.unclear && editing.memberId === m.memberId) return;
                              if (editing?.unclear) all.reload();
                              setEditing({ memberId: m.memberId, version: m.version });
                            }}
                          >
                            Edit
                          </Button>
                          <Button size="sm" variant="danger" disabled={remove.pending || saving} onClick={() => void onRemove(m)}>
                            Remove
                          </Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </List>
        <div className="card-body small muted">People are shown by user ID, there are no names yet. Everybody finds their own under “Your account”.</div>
      </Card>
    </>
  );
}

function RoleSelect({ me, value, onChange }: { me: Membership; value: GrantedRole; onChange: (r: GrantedRole) => void }) {
  return (
    <Field label="Role" hint={value === 'MANAGER' ? 'runs its stores: settings, products, stock, orders, staff' : 'works on orders; sees products and stock'}>
      <Select value={value} onChange={(e) => onChange(e.target.value as GrantedRole)}>
        <option value="STAFF">{ROLE_LABEL.STAFF}</option>
        {can(me.role, 'grantManager') && <option value="MANAGER">{ROLE_LABEL.MANAGER}</option>}
      </Select>
    </Field>
  );
}

function GrantHint({ me, storeIds }: { me: Membership; storeIds: string[] }) {
  const problem = grantProblem(me.role, storeIds);
  if (!problem && storeIds.length > 0) return null;
  return <p className="small muted">{problem ?? 'Without a store they can sign in, but see nothing of this merchant’s stores.'}</p>;
}

interface EditMemberProps {
  merchantId: string;
  me: Membership;
  member: Member;
  /** An earlier save got no clear answer. */
  unclear: boolean;
  onUnclear: () => void;
  /** While it runs no other member can be edited or removed. */
  onSaving: (saving: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
  onChanged: () => void;
}

function EditMember({ merchantId, me, member, unclear, onUnclear, onSaving, onClose, onSaved, onChanged }: EditMemberProps) {
  const { members } = useServices();
  const [role, setRole] = useState<GrantedRole>(member.role === 'MANAGER' ? 'MANAGER' : 'STAFF');
  const [storeIds, setStoreIds] = useState(member.storeIds);
  const save = useAction(async () => {
    onSaving(true);
    try {
      return await members.edit(merchantId, member.memberId, { role, storeIds, version: member.version });
    } catch (e) {
      if (toAppError(e).outcomeUnknown) onUnclear();
      throw e;
    } finally {
      onSaving(false);
    }
  });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (await save.run()) onSaved();
  };
  const changed = save.error?.code === 'MEMBER_CHANGED';

  return (
    <Card
      title={
        <span className="row">
          <h2>Edit member</h2> <IdChip id={member.userId} />
        </span>
      }
    >
      <form className="stack" onSubmit={onSubmit}>
        <RoleSelect me={me} value={role} onChange={setRole} />
        <StorePicker value={storeIds} onChange={setStoreIds} />
        <GrantHint me={me} storeIds={storeIds} />
        {changed ? (
          <Notice tone="warn">
            {memberChangedText(unclear)}{' '}
            <Button size="sm" onClick={onChanged}>
              Load the latest version
            </Button>
          </Notice>
        ) : (
          <ErrorBox error={save.error && noClearAnswer(save.error)} />
        )}
        <div className="row">
          <Button type="submit" variant="primary" loading={save.pending} disabled={changed || grantProblem(me.role, storeIds) !== undefined}>
            Save
          </Button>
          <Button variant="ghost" disabled={save.pending} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

const STATUS_TONE = { PENDING: 'warn', ACCEPTED: 'ok', REVOKED: undefined, EXPIRED: undefined } as const;

interface InvitationsProps {
  merchantId: string;
  me: Membership;
  codeShown: boolean;
  creating: boolean;
  onCreating: (creating: boolean) => void;
  onCreated: (i: NewInvitation) => void;
  onRevoked: (invitationId: string) => void;
}

function Invitations({ merchantId, me, codeShown, creating, onCreating, onCreated, onRevoked }: InvitationsProps) {
  const { invitations } = useServices();
  const all = useAsync(() => loadAllPages((after) => invitations.list(merchantId, after)), [invitations, merchantId]);
  const [role, setRole] = useState<GrantedRole>('STAFF');
  const [storeIds, setStoreIds] = useState<string[]>([]);
  const create = useAction(async () => {
    onCreating(true);
    try {
      return await invitations.create(merchantId, role, storeIds);
    } finally {
      onCreating(false);
    }
  });
  const revoke = useAction(async (i: Invitation) => {
    try {
      await invitations.revoke(merchantId, i.invitationId);
    } catch (e) {
      throw invitationError('revoke', toAppError(e));
    }
    onRevoked(i.invitationId); // its code is dead
  });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const made = await create.run();
    if (made) {
      onCreated(made);
      setStoreIds([]);
    }
    all.reload(); // also after a failure: a lost answer may hide a new invitation
  };

  return (
    <>
      <Card title="Invite someone">
        <form className="stack" onSubmit={onSubmit}>
          <RoleSelect me={me} value={role} onChange={setRole} />
          <StorePicker value={storeIds} onChange={setStoreIds} />
          <GrantHint me={me} storeIds={storeIds} />
          <ErrorBox error={create.error && invitationError('create', create.error, all.data?.complete !== false)} />
          <div className="row">
            <Button type="submit" variant="primary" loading={creating} disabled={codeShown || grantProblem(me.role, storeIds) !== undefined}>
              Create an invitation code
            </Button>
            {codeShown && <span className="small muted">First copy and hide the code above.</span>}
          </div>
        </form>
      </Card>
      <ErrorBox error={revoke.error} />
      <Card title="Invitations" pad={false}>
        <List state={all} empty="No invitations yet.">
          {(items) => (
            <table>
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Role</th>
                  <th>Stores</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {newestFirst(items).map((i) => (
                  <tr key={i.invitationId}>
                    <td>
                      {formatDateTime(i.createdAt)}
                      <div className="small muted">by {i.createdByMemberId === me.memberId ? 'you' : `member ${shortId(i.createdByMemberId)}`}</div>
                    </td>
                    <td>{ROLE_LABEL[i.role]}</td>
                    <td>
                      <StoreNames ids={i.storeIds} />
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[i.status]}>{INVITATION_STATUS_LABEL[i.status] ?? i.status}</Badge>
                      {i.status === 'PENDING' && <div className="small muted">until {formatDateTime(i.expiresAt)}</div>}
                      {i.acceptedByUserId && (
                        <div className="small muted">
                          by <IdChip id={i.acceptedByUserId} />
                        </div>
                      )}
                    </td>
                    <td className="right">
                      {i.status === 'PENDING' && (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={revoke.pending}
                          onClick={async () => {
                            if (!window.confirm('Revoke this invitation? Its code stops working.')) return;
                            await revoke.run(i);
                            all.reload();
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </List>
      </Card>
    </>
  );
}
