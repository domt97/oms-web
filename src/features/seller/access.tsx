import { useRef, type ReactNode } from 'react';
import { accessTo, type Access, type StaffAction } from '../../domain/membership';
import { Empty, Loading } from '../../shared/ui/ui';
import { useMemberships, useMerchant } from './membership';

// What the user's role allows in the merchant of the URL (BR-USR-06). For display only: the services decide.

export function useAccess(): (action: StaffAction) => Access {
  const mine = useMemberships();
  const { membership } = useMerchant();
  return (action) => accessTo(action, { role: membership?.role, loaded: mine.loaded && !mine.hasMore && !mine.loading, failed: mine.error !== undefined });
}

/** For a button or link: shown only when allowed. */
export function useMay(): (action: StaffAction) => boolean {
  const access = useAccess();
  return (action) => access(action) === 'yes';
}

/** For a whole page. Once open it stays while the role is only being loaded again: it may hold a half-filled form. */
export function Only({ action, children }: { action: StaffAction; children: ReactNode }) {
  const access = useAccess()(action);
  const opened = useRef(false);
  if (access === 'yes') opened.current = true;
  if (access === 'no') return <Empty>Your role does not allow this. Ask the owner of the merchant.</Empty>;
  return access === 'yes' || opened.current ? <>{children}</> : <Loading />;
}
