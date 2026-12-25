import { PROFILE_NOT_FOUND, type Profile } from '../../../domain/customer';
import { toAppError } from '../../../domain/errors';
import type { ProfilePort } from '../../../ports';
import type { HttpClient } from '../client';
import { createOwnData } from '../ownData';

// customer-service: the signed-in customer's own profile (ADR 0010; oms-workspace, integration.md → REST — customer-service).
const ME = '/v1/customer/me';

interface ProfileResponse {
  customerId: string;
  name: string;
  phone: string;
  revision: string;
}

/** `userChanged` is called when an answer shows that someone else is signed in by now. */
export function createProfileAdapter(http: HttpClient, userChanged: () => void): ProfilePort {
  const { own, watched } = createOwnData(userChanged);
  const profileOf = (userId: string, answer: ProfileResponse): Profile => {
    const { customerId, name, phone, revision } = own(userId, answer);
    return { customerId, name, phone, revision };
  };
  return {
    get: (userId) =>
      watched(async () => {
        try {
          return profileOf(userId, await http.get<ProfileResponse>(ME));
        } catch (e) {
          // Any other 404 is a wrong route, not "no profile".
          if (toAppError(e).code === PROFILE_NOT_FOUND) return undefined;
          throw e;
        }
      }),
    save: (userId, { name, phone }, revision) => watched(async () => profileOf(userId, await http.put<ProfileResponse>(ME, { name, phone, revision }, { expectedUser: userId }))),
    remove: (userId) => watched(() => http.delete<void>(ME, { expectedUser: userId })),
  };
}
