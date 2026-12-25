import { PROFILE_NOT_FOUND, SIGNED_IN_USER_CHANGED, type Profile } from '../../../domain/customer';
import { AppError, toAppError } from '../../../domain/errors';
import type { ProfilePort } from '../../../ports';
import type { HttpClient } from '../client';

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
  /** The path names nobody, so the answer is compared with the user it was asked for: never another user's data. */
  const own = (userId: string, p: ProfileResponse): Profile => {
    if (p.customerId !== userId) throw new AppError(409, 'Someone else has signed in in this browser.', [], { code: SIGNED_IN_USER_CHANGED });
    return { customerId: p.customerId, name: p.name, phone: p.phone, revision: p.revision };
  };
  const watched = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (e) {
      if (toAppError(e).code === SIGNED_IN_USER_CHANGED) userChanged();
      throw e;
    }
  };
  return {
    get: (userId) =>
      watched(async () => {
        try {
          return own(userId, await http.get<ProfileResponse>(ME));
        } catch (e) {
          // Any other 404 is a wrong route, not "no profile".
          if (toAppError(e).code === PROFILE_NOT_FOUND) return undefined;
          throw e;
        }
      }),
    save: (userId, { name, phone }, revision) => watched(async () => own(userId, await http.put<ProfileResponse>(ME, { name, phone, revision }, { expectedUser: userId }))),
    remove: (userId) => watched(() => http.delete<void>(ME, { expectedUser: userId })),
  };
}
