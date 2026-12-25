import { SIGNED_IN_USER_CHANGED } from '../../domain/customer';
import { AppError, toAppError } from '../../domain/errors';

/**
 * For `/v1/…/me`: the path names nobody and the browser may hold someone else's cookie by now, so every answer is compared with
 * the user it was asked for. `userChanged` is called when someone else turns out to be signed in.
 */
export function createOwnData(userChanged: () => void) {
  return {
    /** The answer, or a rejection when it is another user's. */
    own<T extends { customerId: string }>(userId: string, answer: T): T {
      if (answer.customerId !== userId) throw new AppError(409, 'Someone else has signed in in this browser.', [], { code: SIGNED_IN_USER_CHANGED });
      return answer;
    },
    async watched<T>(call: () => Promise<T>): Promise<T> {
      try {
        return await call();
      } catch (e) {
        if (toAppError(e).code === SIGNED_IN_USER_CHANGED) userChanged();
        throw e;
      }
    },
  };
}
