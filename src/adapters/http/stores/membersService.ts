import type { Invitation, Member } from '../../../domain/members';
import type { InvitationPort, MemberPort } from '../../../ports';
import type { HttpClient } from '../client';

// stores-service: the members of a merchant and the invitations to become one (ADR 0008).
const BASE = '/v1/store';
const merchant = (merchantId: string) => `${BASE}/merchants/${encodeURIComponent(merchantId)}`;
const PAGE_SIZE = 50; // the most the endpoints give

interface MemberResponse {
  memberId: string;
  userId: string;
  role: Member['role'];
  storeIds: string[];
  status: string;
  version: number;
}

interface MemberPageResponse {
  items: MemberResponse[];
  nextAfter?: string | null;
}

interface InvitationPageResponse {
  items: Array<Omit<Invitation, 'acceptedByUserId'> & { acceptedByUserId?: string | null }>;
  nextAfter?: string | null;
}

interface CreatedInvitationResponse {
  invitationId: string;
  code: string;
  expiresAt: string;
}

const toMember = (m: MemberResponse): Member => ({ memberId: m.memberId, userId: m.userId, role: m.role, storeIds: m.storeIds, version: m.version });

export function createMemberAdapter(http: HttpClient): MemberPort {
  return {
    list: async (merchantId, after) => {
      const p = await http.get<MemberPageResponse>(`${merchant(merchantId)}/members`, { pageSize: PAGE_SIZE, after });
      return { items: p.items.map(toMember), next: p.nextAfter ?? undefined };
    },
    edit: async (merchantId, memberId, input) =>
      toMember(await http.put<MemberResponse>(`${merchant(merchantId)}/members/${encodeURIComponent(memberId)}`, { role: input.role, storeIds: input.storeIds, version: input.version })),
    remove: async (merchantId, memberId) => {
      await http.post<unknown>(`${merchant(merchantId)}/members/${encodeURIComponent(memberId)}/remove`);
    },
  };
}

export function createInvitationAdapter(http: HttpClient): InvitationPort {
  return {
    list: async (merchantId, after) => {
      const p = await http.get<InvitationPageResponse>(`${merchant(merchantId)}/invitations`, { pageSize: PAGE_SIZE, after });
      return {
        items: p.items.map((i) => ({
          invitationId: i.invitationId,
          role: i.role,
          storeIds: i.storeIds,
          status: i.status,
          expiresAt: i.expiresAt,
          createdAt: i.createdAt,
          createdByMemberId: i.createdByMemberId,
          acceptedByUserId: i.acceptedByUserId ?? undefined,
        })),
        next: p.nextAfter ?? undefined,
      };
    },
    create: async (merchantId, role, storeIds) => {
      const c = await http.post<CreatedInvitationResponse>(`${merchant(merchantId)}/invitations`, { role, storeIds });
      return { invitationId: c.invitationId, code: c.code, expiresAt: c.expiresAt };
    },
    revoke: async (merchantId, invitationId) => {
      await http.post<unknown>(`${merchant(merchantId)}/invitations/${encodeURIComponent(invitationId)}/revoke`);
    },
    accept: async (code) => ({ merchantId: (await http.post<{ merchantId: string }>(`${BASE}/invitations/accept`, { code })).merchantId }),
  };
}
