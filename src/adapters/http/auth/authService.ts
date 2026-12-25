import { afterMe, PASSWORD_CHANGE_UNKNOWN, passwordFailure, senderNow, type AuthState, type MeAnswer, type PasswordChange, type SignedOutReason, type SessionUser } from '../../../domain/auth';
import { AppError, toAppError } from '../../../domain/errors';
import type { AuthPort } from '../../../ports';
import type { HttpClient, SessionHooks } from '../client';

// The session of shoppers and staff through oms-gateway's /auth/** (oms-workspace, integration.md → REST — oms-gateway).
// Everything here lives in memory: nothing about the session goes to storage, the console or a URL.

/**
 * The gateway may need about 22 s (a refresh, auth-service, storing the session). Giving up earlier would throw the new
 * session away, so this timeout is not configurable.
 */
export const PASSWORD_TIMEOUT_MS = 30_000;
/** How long another tab's password change is waited for when its end is never announced (tab closed). */
const FOREIGN_CHANGE_LIMIT_MS = PASSWORD_TIMEOUT_MS + 5_000;

/** What tabs of this browser tell each other: they share one cookie. No user data. */
export type AuthSignal = 'signed-in' | 'signed-out' | 'change-start' | 'change-end';

export interface AuthChannel {
  post(signal: AuthSignal): void;
  listen(listener: (signal: AuthSignal) => void): void;
}

export function createAuthChannel(): AuthChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const channel = new BroadcastChannel('oms-auth');
  return {
    post: (signal) => channel.postMessage(signal),
    listen: (listener) => channel.addEventListener('message', (e: MessageEvent<AuthSignal>) => listener(e.data)),
  };
}

export interface AuthAdapter extends AuthPort {
  /** For the client of the `/v1` calls. */
  session: SessionHooks;
}

/** `http` must be a client without session hooks. */
export function createAuthAdapter(http: HttpClient, options: { channel?: AuthChannel; foreignChangeLimitMs?: number } = {}): AuthAdapter {
  const { channel } = options;
  let state: AuthState = { status: 'unknown' };
  const listeners = new Set<() => void>();
  const set = (next: AuthState) => {
    if (next === state) return;
    state = next;
    listeners.forEach((l) => l());
  };

  // Advanced whenever the session is known to have changed: an /auth/me answer asked for before that says nothing.
  let epoch = 0;
  const enter = (next: AuthState) => {
    epoch++;
    set(next);
  };
  // The last thing the user did in any tab was signing out.
  let left = false;
  const leave = () => {
    left = true;
    enter(signedOut('left'));
  };
  const signedOut = (reason: SignedOutReason, othersMayBeSignedIn = false): AuthState => ({ status: 'signedOut', reason, othersMayBeSignedIn });

  // While password changes run (this tab's or another's), the browser may still hold the cookie of the session that was
  // just renamed: nobody asks /auth/me until all of them have ended.
  const changes = new Set<Promise<void>>();
  const beginChange = () => {
    let resolve = () => {};
    const running = new Promise<void>((r) => {
      resolve = r;
    });
    changes.add(running);
    return () => {
      changes.delete(running);
      resolve();
    };
  };

  let asking: { epoch: number; answer: Promise<MeAnswer> } | undefined;
  const askMe = async (): Promise<MeAnswer> => {
    for (;;) {
      while (changes.size > 0) await Promise.all(changes);
      if (asking?.epoch !== epoch) {
        const mine: { epoch: number; answer: Promise<MeAnswer> } = {
          epoch,
          answer: http.get<SessionUser>('/auth/me').then(
            (u): MeAnswer => ({ kind: 'user', user: { userId: u.userId, displayName: u.displayName } }),
            (e: unknown): MeAnswer => (toAppError(e).status === 401 ? { kind: 'none' } : { kind: 'failed', error: toAppError(e) }),
          ),
        };
        asking = mine;
        void mine.answer.then(() => {
          if (asking === mine) asking = undefined;
        });
      }
      const asked = asking!;
      const answer = await asked.answer;
      if (asked.epoch !== epoch || changes.size > 0) continue; // the session changed meanwhile: ask again
      if (answer.kind === 'user') left = false;
      set(afterMe(state, answer));
      return answer;
    }
  };

  const foreignChanges: Array<() => void> = [];
  channel?.listen((signal) => {
    if (signal === 'change-start') {
      const end = beginChange();
      const finish = () => {
        clearTimeout(timer);
        const i = foreignChanges.indexOf(finish);
        if (i >= 0) foreignChanges.splice(i, 1);
        end();
      };
      const timer = setTimeout(finish, options.foreignChangeLimitMs ?? FOREIGN_CHANGE_LIMIT_MS);
      foreignChanges.push(finish);
      return;
    }
    if (signal === 'signed-out') {
      leave();
      return;
    }
    if (signal === 'change-end') foreignChanges[0]?.();
    else left = false;
    epoch++;
    // A tab that has not asked yet will do so itself.
    if (state.status !== 'unknown') void askMe();
  });

  /** Ends whatever session the browser holds; only when that is known to be the one meant. */
  const endSession = () => http.post<void>('/auth/logout', undefined, undefined, { timeoutMs: 5_000 }).catch(() => undefined);

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async refresh() {
      return (await askMe()).kind !== 'failed';
    },
    async login(username, password) {
      const u = await http.post<SessionUser>('/auth/login', { username, password });
      left = false;
      enter({ status: 'signedIn', user: { userId: u.userId, displayName: u.displayName } });
      channel?.post('signed-in');
    },
    async signUp(username, password) {
      await http.post<{ userId: string }>('/auth/sign-up', { username, password });
    },
    async logout() {
      try {
        await http.post<void>('/auth/logout');
      } catch (e) {
        // The gateway may have done it all the same.
        if ((await askMe()).kind !== 'none') throw e;
      }
      leave();
      channel?.post('signed-out');
    },
    async signOutEverywhere() {
      try {
        await http.post<void>('/auth/sign-out-everywhere');
      } catch (e) {
        await askMe();
        throw e;
      }
      leave();
      channel?.post('signed-out');
    },
    async changePassword(currentPassword, newPassword): Promise<PasswordChange> {
      const end = beginChange();
      channel?.post('change-start');
      const started = epoch; // moved = another tab signed in or out meanwhile
      let ask = false;
      let ifNobody: AuthState | undefined; // what to say when /auth/me then finds nobody signed in
      try {
        const r = await http.post<PasswordChange>('/auth/password', { currentPassword, newPassword }, undefined, { timeoutMs: PASSWORD_TIMEOUT_MS });
        if (!r.signedIn) {
          const changed = signedOut('passwordChanged', !r.otherSessionsSignedOut);
          if (epoch === started) enter(changed);
          else {
            ask = true;
            ifNobody = changed;
          }
        } else if (left) {
          // Signed out while the change ran, yet the change brought a new session: the sign-out wins.
          await endSession();
          epoch++;
        } else {
          epoch++;
          ask = state.status !== 'signedIn';
        }
        return { signedIn: r.signedIn, otherSessionsSignedOut: r.otherSessionsSignedOut };
      } catch (e) {
        const failure = toAppError(e);
        const outcome = passwordFailure(failure);
        if (outcome === 'notSignedIn') ask = true;
        if (outcome !== 'unknown') throw failure;
        // Same end as the gateway's own PASSWORD_CHANGE_UNKNOWN, which has ended the session already. Without that answer
        // it is ended here, unless the browser may hold a newer one by now.
        if (failure.code !== PASSWORD_CHANGE_UNKNOWN && epoch === started) await endSession();
        if (epoch === started) enter(signedOut('passwordUnknown'));
        else {
          ask = true;
          ifNobody = signedOut('passwordUnknown');
        }
        throw new AppError(failure.status, failure.message, [], { code: PASSWORD_CHANGE_UNKNOWN });
      } finally {
        end();
        channel?.post('change-end');
        if (ask && (await askMe()).kind === 'none' && ifNobody) enter(ifNobody);
      }
    },
    session: {
      currentUserId: () => (state.status === 'signedIn' ? state.user.userId : undefined),
      senderNow: async (sentAs) => senderNow(sentAs, await askMe()),
    },
  };
}
