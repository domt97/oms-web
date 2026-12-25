import type { AppError } from '../../domain/errors';
import { useAction } from '../lib/async';
import { useServices } from '../lib/services';
import { Button, ErrorBox } from '../ui/ui';

/** Nobody could say who is signed in: never shown as signed out. */
export function SessionUnavailable({ error }: { error: AppError }) {
  const { auth } = useServices();
  const again = useAction(auth.refresh);
  return (
    <div className="sf-auth stack">
      <ErrorBox error={error} title="Cannot check whether you are signed in" />
      <div>
        <Button loading={again.pending} onClick={() => void again.run()}>
          Try again
        </Button>
      </div>
    </div>
  );
}
