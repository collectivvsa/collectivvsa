// The member app's session. The access token is held only in this page's memory, and after a reload the
// session is restored through the refresh cookie.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  API_BASE_URL,
  ApiError,
  SessionSupersededError,
  SubjectChangedError,
  apiFetch,
  supersededByAnotherTab,
  type ApiFetchOptions,
  type Fetcher,
} from '../api/client';
import { logoutFor, refreshFor } from '../api/auth';
import { withRefreshLock } from '../api/refreshLock';
import { noteRequestSent, requestsHeld, requestsResume } from '../api/quiet';
import { claimsMatch, decodeTokenClaims, sameSubject, type TokenClaims } from '../api/accessTokenClaims';
import { queryClient } from '../api/queryClient';
import {
  clearCheckinsFor,
  deleteCheckinQueue,
  joinDeviceSession,
  reopenCheckinQueueFor,
  startDeviceSession,
} from '../pwa/checkinQueue';
import type { CheckinIdentity } from '../pwa/checkinQueue';
import type { SubjectRole } from '../api/types';
import { markLogoutPending, clearLogoutPending, isLogoutPending } from './logoutBarrier';
import { resetDisplaySettings } from '../display/reset';
import { forgetLeftoverDeviceCopy, forgetMemberKeys, holdAfterRestore } from '../crypto/memberKeys';
import { forgetPendingInviteWords } from '../crypto/pendingInviteWords';
import { forgetAfterReset } from '../crypto/afterReset';

export interface Session {
  role: SubjectRole;
  initiativeId: string;
  accessToken: string;
}

interface AuthContextValue {
  session: Session | null;
  login: (session: Session) => void;
  logout: () => Promise<void>;
  offlineDataWipeUnconfirmed: boolean;
  retryOfflineDataWipe: () => Promise<void>;
  authFetch: Fetcher;
  authBlob: (path: string) => Promise<Blob>;
  authFetchAs: (expected: TokenClaims, path: string, options?: ApiFetchOptions) => Promise<unknown>;
  restoreSession: (role: SubjectRole) => Promise<Session | null>;
}

// Removes the app's local storage entries that could show which group this device was used for: read
// markers, dismissed notices and hint states. Display settings are reset separately.
function clearClientTraces(): void {
  const IDENTIFYING_PREFIXES = ['read:', 'strike-change-dismissed:', 'chat-identity-notice-dismissed-at:', 'dismissed:'];
  const IDENTIFYING_KEYS = ['collectivvsa-guide-collapsed', 'collectivvsa-anchor-used', 'collectivvsa-anchor-hint-dismissed'];
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (IDENTIFYING_PREFIXES.some((p) => key.startsWith(p)) || IDENTIFYING_KEYS.includes(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
  }
}

// The whole offline check-in database is deleted only at a member's own sign-out, never at a sign-in or an
// automatic sign-out, so attendance still waiting to be sent is kept.
async function clearOfflineCheckinQueue(): Promise<boolean> {
  try {
    return await deleteCheckinQueue();
  } catch {
    return true;
  }
}

function checkinIdentityOf(session: Session): CheckinIdentity | null {
  const sub = decodeTokenClaims(session.accessToken)?.sub;
  return sub ? { sub, initiativeId: session.initiativeId, role: session.role } : null;
}

// At every sign-in and sign-out: empties the server data cached in memory and removes those local storage
// entries.
function purgeIdentityScopedState(): void {
  try {
    queryClient.clear();
  } catch {
  }
  clearClientTraces();
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialSession = null,
}: {
  children: ReactNode;
  initialSession?: Session | null;
}) {
  const [session, setSession] = useState<Session | null>(initialSession);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const refreshPromiseRef = useRef<Promise<string> | null>(null);
  const authGenRef = useRef(0);
  const restorePromiseRef = useRef<Promise<Session | null> | null>(null);
  const restoreBlockedRef = useRef(false);

  // A sign-in. When it replaces another account, that account's display settings and keys are cleared. It
  // also signs this browser out of the other role, so one account is signed in per browser.
  const login = useCallback((next: Session) => {
    clearLogoutPending(next.role);
    const previous = sessionRef.current;
    if (previous && !sameSubject(previous.accessToken, next.accessToken)) {
      resetDisplaySettings();
      void forgetMemberKeys();
    }
    const other: SubjectRole = next.role === 'organizer' ? 'participant' : 'organizer';
    markLogoutPending(other);
    void withRefreshLock(() => logoutFor(other)).then(() => clearLogoutPending(other), () => undefined);
    purgeIdentityScopedState();
    if (next.role === 'participant') startDeviceSession();
    const identity = checkinIdentityOf(next);
    if (identity) reopenCheckinQueueFor(identity);
    authGenRef.current += 1;
    sessionRef.current = next;
    setSession(next);
  }, []);

  const [wipeUnconfirmed, setWipeUnconfirmed] = useState(false);
  const pendingWipeRef = useRef<{ kind: 'device' } | { kind: 'account'; identity: CheckinIdentity } | null>(null);
  const runWipe = useCallback(async (pending: NonNullable<typeof pendingWipeRef.current>) => {
    const done = pending.kind === 'device' ? await clearOfflineCheckinQueue() : await clearCheckinsFor(pending.identity);
    pendingWipeRef.current = done ? null : pending;
    setWipeUnconfirmed(!done);
  }, []);
  const retryOfflineDataWipe = useCallback(async () => {
    const pending = pendingWipeRef.current;
    if (!pending) {
      setWipeUnconfirmed(false);
      return;
    }
    await runWipe(pending);
  }, [runWipe]);

  // Every sign-out, explicit or automatic: clears the cached data, resets the display settings, and
  // forgets the member's keys, an unfinished join's invite words and the email-reset mark. The session is
  // then not restored in this page.
  const clearSession = useCallback(() => {
    purgeIdentityScopedState();
    resetDisplaySettings();
    void forgetMemberKeys();
    forgetPendingInviteWords();
    forgetAfterReset();
    restoreBlockedRef.current = true;
    authGenRef.current += 1;
    sessionRef.current = null;
    setSession(null);
  }, []);

  // An explicit sign-out: marked unconfirmed first, then the session is cleared and offline check-ins are
  // deleted (the whole database for a member, only their own for an organizer). Then the server is asked
  // to revoke the session, and if that fails the mark stays, so a reload does not restore it.
  const logout = useCallback(async () => {
    const current = sessionRef.current;
    if (current) markLogoutPending(current.role);
    clearSession();
    if (current?.role === 'participant') await runWipe({ kind: 'device' });
    else if (current) {
      const identity = checkinIdentityOf(current);
      if (identity) await runWipe({ kind: 'account', identity });
    }
    if (!current) return;
    try {
      await withRefreshLock(() => logoutFor(current.role));
      clearLogoutPending(current.role);
    } catch {
    }
  }, [clearSession, runWipe]);

  // One refresh at a time, shared with other tabs and the service worker through a lock. A new token is
  // kept only if it is for the same account that asked.
  const refreshAccessToken = useCallback((role: SubjectRole): Promise<string> => {
    if (!refreshPromiseRef.current) {
      const startedGen = authGenRef.current;
      const startedToken = sessionRef.current?.accessToken;
      refreshPromiseRef.current = (async () => {
        try {
          const refreshed = await withRefreshLock(() => refreshFor(role));
          const live = sessionRef.current;
          if (authGenRef.current !== startedGen || !live || !startedToken) {
            throw new SessionSupersededError('local');
          }
          if (!sameSubject(startedToken, refreshed.accessToken)) {
            throw new SessionSupersededError('foreign');
          }
          const next: Session = { ...live, accessToken: refreshed.accessToken };
          sessionRef.current = next;
          setSession(next);
          return refreshed.accessToken;
        } finally {
          refreshPromiseRef.current = null;
        }
      })();
    }
    return refreshPromiseRef.current;
  }, []);

  // After a reload: rebuilds the session from the refresh cookie, taking the group and role from the
  // token, never from the address. Refused after a sign-out in this page or one the server has not
  // confirmed.
  const restoreSession = useCallback(async (role: SubjectRole): Promise<Session | null> => {
    if (sessionRef.current) return sessionRef.current;
    if (restoreBlockedRef.current) return null;
    if (isLogoutPending(role)) return null;
    if (!restorePromiseRef.current) {
      const startedGen = authGenRef.current;
      restorePromiseRef.current = (async () => {
        try {
          const refreshed = await withRefreshLock(() => refreshFor(role));
          const claims = decodeTokenClaims(refreshed.accessToken);
          if (!claims?.initiativeId || claims.role !== role) return null;
          if (authGenRef.current !== startedGen || sessionRef.current || restoreBlockedRef.current) {
            return sessionRef.current;
          }
          const next: Session = { role, initiativeId: claims.initiativeId, accessToken: refreshed.accessToken };
          if (role === 'participant') joinDeviceSession();
          sessionRef.current = next;
          setSession(next);
          if (claims.sub) {
            void holdAfterRestore({ initiativeId: claims.initiativeId, subjectId: claims.sub, unlockSecret: refreshed.unlockSecret });
          }
          return next;
        } catch (err) {
          // A refused session deletes the device copy of the member's key.
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) void forgetLeftoverDeviceCopy();
          return null;
        } finally {
          restorePromiseRef.current = null;
        }
      })();
    }
    return restorePromiseRef.current;
  }, []);

  // An answer is delivered only if no sign-in or sign-out happened while it was on its way, so one
  // account's data cannot reach the next account's screen.
  const ownAnswer = useCallback(<R,>(startedGen: number, value: R): R => {
    if (authGenRef.current !== startedGen) throw new SubjectChangedError();
    return value;
  }, []);

  // Signed-in requests carry the access token. On a 401 the token is refreshed once and the request
  // retried, but only if the same account is still signed in. A 401 after that ends the session.
  const authFetch = useCallback(async function authFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
    const current = sessionRef.current;
    if (!current) {
      throw new ApiError(401, 'missing_access_token');
    }
    const startedGen = authGenRef.current;

    try {
      return ownAnswer(startedGen, await apiFetch<T>(path, { ...options, accessToken: current.accessToken }));
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) {
        throw err;
      }

      let accessToken: string;
      try {
        accessToken = await refreshAccessToken(current.role);
      } catch (refreshErr) {
        if (!(refreshErr instanceof SessionSupersededError) || supersededByAnotherTab(refreshErr)) {
          clearSession();
        }
        throw refreshErr;
      }

      const live = sessionRef.current;
      if (
        !live
        || live.role !== current.role
        || live.initiativeId !== current.initiativeId
        || !sameSubject(current.accessToken, live.accessToken)
      ) {
        throw new SubjectChangedError();
      }

      try {
        return ownAnswer(startedGen, await apiFetch<T>(path, { ...options, accessToken }));
      } catch (retryErr) {
        if (retryErr instanceof ApiError && retryErr.status === 401) {
          clearSession();
        }
        throw retryErr;
      }
    }
  }, [clearSession, ownAnswer, refreshAccessToken]) as Fetcher;

  // For the offline check-in queue: sends only while the signed-in account is the one that queued the
  // entry, checked again after a refresh.
  const authFetchAs = useCallback(
    async (expected: TokenClaims, path: string, options?: ApiFetchOptions): Promise<unknown> => {
      const boundToken = (): string => {
        const current = sessionRef.current;
        if (!current) throw new ApiError(401, 'missing_access_token');
        const live: TokenClaims = {
          sub: decodeTokenClaims(current.accessToken)?.sub,
          initiativeId: current.initiativeId,
          role: current.role,
        };
        if (!claimsMatch(expected, live)) throw new SubjectChangedError();
        return current.accessToken;
      };
      try {
        return await apiFetch(path, { ...options, accessToken: boundToken() });
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        const current = sessionRef.current;
        if (!current) throw new ApiError(401, 'missing_access_token');
        await refreshAccessToken(current.role);
        return await apiFetch(path, { ...options, accessToken: boundToken() });
      }
    },
    [refreshAccessToken],
  );

  // Files and downloads, fetched with the same token, refresh and account checks as other signed-in
  // requests.
  const authBlob = useCallback(
    async function authBlob(path: string): Promise<Blob> {
      const current = sessionRef.current;
      if (!current) throw new ApiError(401, 'missing_access_token');
      const startedGen = authGenRef.current;
      const doFetch = async (token: string): Promise<Response> => {
        if (requestsHeld()) await requestsResume();
        noteRequestSent();
        return fetch(`${API_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` }, credentials: 'include' });
      };

      let res = await doFetch(current.accessToken);
      if (res.status === 401) {
        let accessToken: string;
        try {
          accessToken = await refreshAccessToken(current.role);
        } catch (refreshErr) {
          if (!(refreshErr instanceof SessionSupersededError) || supersededByAnotherTab(refreshErr)) {
            clearSession();
          }
          throw refreshErr;
        }
        const live = sessionRef.current;
        if (
          !live
          || live.role !== current.role
          || live.initiativeId !== current.initiativeId
          || !sameSubject(current.accessToken, live.accessToken)
        ) {
          throw new SubjectChangedError();
        }
        res = await doFetch(accessToken);
        if (res.status === 401) clearSession();
      }
      if (!res.ok) throw new ApiError(res.status, 'blob_fetch_failed');
      return ownAnswer(startedGen, await res.blob());
    },
    [clearSession, ownAnswer, refreshAccessToken],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      login,
      logout,
      authFetch,
      authFetchAs,
      authBlob,
      restoreSession,
      offlineDataWipeUnconfirmed: wipeUnconfirmed,
      retryOfflineDataWipe,
    }),
    [session, login, logout, authFetch, authFetchAs, authBlob, restoreSession, wipeUnconfirmed, retryOfflineDataWipe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

// The session when there is one, for a public read that a signed-in app still sends with its token.
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
