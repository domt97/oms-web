import { useState } from 'react';
import type { DeliveryForm } from '../../../domain/checkout';
import { formatPhone } from '../../../domain/customer';
import { useAsync } from '../../../shared/lib/async';
import { useServices } from '../../../shared/lib/services';

export interface DeliveryFormState {
  form: DeliveryForm;
  change: (more: Partial<DeliveryForm>) => void;
}

const EMPTY: DeliveryForm = { recipientName: '', phone: '', line1: '', line2: '', ward: '', city: '', postalCode: '' };

/** What is typed stays as long as the page is open, whatever becomes of a try. The profile fills in a name and phone not touched yet (BR-USR-15). */
export function useDeliveryForm(userId: string): DeliveryFormState {
  const { profile } = useServices();
  const saved = useAsync(() => profile.get(userId), [profile, userId]).data;
  const [typed, setTyped] = useState<Partial<DeliveryForm>>({});
  return {
    form: { ...EMPTY, ...(saved && { recipientName: saved.name, phone: formatPhone(saved.phone) }), ...typed },
    change: (more) => setTyped((t) => ({ ...t, ...more })),
  };
}
