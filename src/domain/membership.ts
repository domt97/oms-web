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

/** What the Seller Centre offers by role (BR-USR-06, BR-MER-07). Orders are open to every role. */
export type StaffAction =
  | 'createStore'
  /** Settings, hours, closing, closures. */
  | 'manageStore'
  /** Products, collections, import. */
  | 'manageCatalog'
  | 'adjustStock'
  | 'manageMembers'
  | 'grantManager'
  /** Members and invitations without any store. */
  | 'grantNoStore';

const ALLOWED: Record<StaffAction, StaffRole[]> = {
  createStore: ['OWNER'],
  manageStore: ['OWNER', 'MANAGER'],
  manageCatalog: ['OWNER', 'MANAGER'],
  adjustStock: ['OWNER', 'MANAGER'],
  manageMembers: ['OWNER', 'MANAGER'],
  grantManager: ['OWNER'],
  grantNoStore: ['OWNER'],
};

/** For display only. The services decide; stores, catalog and stock are not checked by role there yet. */
export function can(role: StaffRole, action: StaffAction): boolean {
  return ALLOWED[action].includes(role);
}

export type Access = 'yes' | 'no' | 'loading';

/** Without a role: still loading, not a member, or (when the memberships cannot be loaded) shown, so that an outage does not stop an owner. */
export function accessTo(action: StaffAction, my: { role?: StaffRole; loaded: boolean; failed: boolean }): Access {
  if (my.role) return can(my.role, action) ? 'yes' : 'no';
  if (my.failed) return 'yes';
  return my.loaded ? 'no' : 'loading';
}
