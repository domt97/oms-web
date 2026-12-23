import type { StoreStatus } from './store';

export type StaffRole = 'OWNER' | 'MANAGER' | 'STAFF';

/** One merchant the signed-in user works for (BR-MER-09: one role in each). */
export interface Membership {
  memberId: string;
  merchantId: string;
  merchantName: string;
  role: StaffRole;
}

/** A store the member holds; the OWNER holds all (BR-MER-10). */
export interface MemberStore {
  id: string;
  code: string;
  name: string;
  status: StoreStatus;
}
