import { AppError } from './errors';
import { can, type Membership, type StaffRole } from './membership';

export type GrantedRole = Exclude<StaffRole, 'OWNER'>;

/** An active member. The backend knows no names: people are told apart by user id (BR-USR-07). */
export interface Member {
  memberId: string;
  userId: string;
  role: StaffRole;
  /** Empty for the OWNER, who holds every store. */
  storeIds: string[];
  /** Sent back with an edit; 409 when it moved on. */
  version: number;
}

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface Invitation {
  invitationId: string;
  role: GrantedRole;
  storeIds: string[];
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  createdByMemberId: string;
  acceptedByUserId?: string;
}

/** The code is a secret: shown once, kept in memory only, never in a URL, storage or the console. */
export interface NewInvitation {
  invitationId: string;
  code: string;
  expiresAt: string;
}

/** BR-MER-10. */
export const MEMBER_STORES_MAX = 100;

export const ROLE_LABEL: Record<StaffRole, string> = { OWNER: 'Owner', MANAGER: 'Manager', STAFF: 'Staff' };
export const INVITATION_STATUS_LABEL: Record<InvitationStatus, string> = { PENDING: 'Waiting', ACCEPTED: 'Accepted', REVOKED: 'Revoked', EXPIRED: 'Expired' };

/** 32 bytes as base64url. */
export const isInvitationCode = (text: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(text);

/** BR-MER-07: nobody handles itself or the OWNER; a MANAGER handles STAFF only (the list holds no other STAFF). */
export function canHandle(actor: Pick<Membership, 'role' | 'memberId'>, member: Member): boolean {
  if (member.role === 'OWNER' || member.memberId === actor.memberId) return false;
  return can(actor.role, 'manageMembers') && (member.role === 'STAFF' || can(actor.role, 'grantManager'));
}

/** Why `actorRole` may not give these stores, if so. */
export function grantProblem(actorRole: StaffRole, storeIds: string[]): string | undefined {
  if (storeIds.length > MEMBER_STORES_MAX) return `Choose at most ${MEMBER_STORES_MAX} stores.`;
  if (storeIds.length === 0 && !can(actorRole, 'grantNoStore')) return 'Choose at least one store.';
  return undefined;
}

const ROLE_ORDER: StaffRole[] = ['OWNER', 'MANAGER', 'STAFF'];

/** The lists arrive in random order (by id). */
export const sortMembers = (members: Member[]): Member[] =>
  [...members].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.userId.localeCompare(b.userId));
export const newestFirst = (invitations: Invitation[]): Invitation[] => [...invitations].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

/**
 * Accepts invitations. "Already used" and a lost answer can both mean that this very user has just joined: then their
 * merchants have one more than before the code was first sent. "Before" is read fresh for every code; a repeat of a code
 * whose outcome was unclear keeps the first one, or the merchant would no longer look new.
 */
export function invitationAcceptor(send: (code: string) => Promise<{ merchantId: string }>, readMine: () => Promise<{ items: Membership[]; next?: string }>) {
  let unclear: { code: string; before: string[] | undefined } | undefined;
  return async (code: string): Promise<{ merchantId: string }> => {
    if (unclear?.code !== code) {
      const mine = await readMine().catch(() => undefined);
      unclear = { code, before: mine && mine.next === undefined ? mine.items.map((m) => m.merchantId) : undefined };
    }
    const { before } = unclear;
    try {
      const joined = await send(code);
      unclear = undefined;
      return joined;
    } catch (e) {
      const maybeJoined = e instanceof AppError && (e.code === 'INVITATION_USED' || e.outcomeUnknown);
      if (!maybeJoined) unclear = undefined;
      if (!(e instanceof AppError)) throw e;
      if (maybeJoined && before) {
        const now = await readMine().catch(() => undefined);
        const joined = now?.items.find((m) => !before.includes(m.merchantId));
        if (joined || (now && e.code === 'INVITATION_USED')) unclear = undefined; // clear now: joined, or used by someone else
        if (joined) return { merchantId: joined.merchantId };
      }
      throw new AppError(e.status, acceptText(e), [], { code: e.code, outcomeUnknown: e.outcomeUnknown, requestId: e.requestId });
    }
  };
}

function acceptText(e: AppError): string {
  if (e.outcomeUnknown) return `No clear answer from the server${e.requestId ? ` (request ${e.requestId})` : ''}. Look at your merchants; if the new one is not there, you can safely try again.`;
  if (e.code === 'INVITATION_USED') return 'This invitation has already been used. If that was you, the merchant is in your list.';
  if (e.code === 'INVITATION_INVALID') return 'The person who invited you may no longer give this access. Ask for a new invitation.';
  if (e.code === 'ALREADY_MEMBER') return 'You already work for this merchant. The invitation was not used.';
  if (e.status === 400) return 'This is not an invitation code. Copy the whole code.';
  if (e.isNotFound) return 'This invitation is unknown, revoked or older than 7 days. Ask for a new one.';
  return e.message;
}

/**
 * Removes a member. A lost answer, or a 404, may mean that it is done already: 'gone' = no longer among the members this
 * user can see.
 */
export async function removeMember(memberId: string, send: () => Promise<void>, readAll: () => Promise<{ items: Member[]; complete: boolean }>): Promise<'removed' | 'gone'> {
  try {
    await send();
    return 'removed';
  } catch (e) {
    if (e instanceof AppError && (e.isNotFound || e.outcomeUnknown)) {
      const now = await readAll().catch(() => undefined);
      if (now?.complete && !now.items.some((m) => m.memberId === memberId)) return 'gone';
      if (e.outcomeUnknown) throw noClearAnswer(e);
    }
    throw e;
  }
}

/** For writes that change nothing when repeated (edit, remove, revoke). */
export function noClearAnswer(e: AppError): AppError {
  if (!e.outcomeUnknown) return e;
  return new AppError(e.status, `No clear answer from the server${e.requestId ? ` (request ${e.requestId})` : ''}. You can safely try again.`, [], { code: e.code, outcomeUnknown: true });
}

/** The member has another version than the form. After an edit without an answer, that edit may be the change. */
export const memberChangedText = (triedBefore: boolean): string =>
  triedBefore ? 'This member has changed, perhaps by your earlier try. Check the latest version.' : 'Someone else changed this member meanwhile. Your changes were not saved.';

/** `listComplete`: whether the list on the page holds every invitation. */
export function invitationError(action: 'create' | 'revoke', e: AppError, listComplete = true): AppError {
  if (action === 'revoke') {
    if (e.code === 'INVITATION_USED') return new AppError(409, 'This invitation was already accepted: the person is a member now. Remove them under Members if needed.', [], { code: e.code });
    return noClearAnswer(e);
  }
  if (!e.outcomeUnknown) return e;
  const text = listComplete
    ? 'No clear answer from the server. If a new invitation is in the list below, nobody has its code: revoke it, then invite again.'
    : 'No clear answer from the server. A new invitation may exist, also if the list below does not show it. Nobody has its code, and it ends after 7 days. You can invite again.';
  return new AppError(e.status, text, [], { outcomeUnknown: true });
}
