import { PasswordCards } from '../../../shared/account/PasswordCards';
import { IdChip, PageHeader } from '../../../shared/ui/ui';
import { useConfirmLosingChanges, useStaffUser } from '../membership';

export function ChangePasswordPage() {
  const user = useStaffUser();
  const mayForget = useConfirmLosingChanges();
  return (
    <>
      <PageHeader title="Your account" sub={<>Signed in as <strong>{user.displayName}</strong> · your user ID <IdChip id={user.userId} /></>} />
      <PasswordCards user={user} mayLeave={mayForget} />
    </>
  );
}
