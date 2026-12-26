// The operator console's sign-in state, separate from the member app's. The access token is kept in memory
// only, and the refresh token is an httpOnly cookie this code never reads.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ApiError,
  SessionSupersededError,
  SubjectChangedError,
  apiFetch,
  supersededByAnotherTab,
  type ApiFetchOptions,
  type Fetcher,
} from '../api/client';
import { adminLogout, adminRefresh } from '../api/admin';
import { withRefreshLock } from '../api/refreshLock';
import { decodeTokenClaims, sameSubject } from '../api/accessTokenClaims';
import { queryClient } from '../api/queryClient';
import { markLogoutPending, clearLogoutPending, isLogoutPending } from '../auth/logoutBarrier';

// Drops every cached console answer when an operator signs in or out, so the next operator in this tab is
// not shown the last one's data.
function purgeAdminCache(): void {
  try {
    queryClient.removeQueries({ queryKey: ['admin'] });
  } catch {
  }
}

interface AdminAuthValue {
  session: { accessToken: string } | null;
  login: (accessToken: string) => void;
  logout: () => Promise<void>;
  credentialsReplaced: (authenticator: boolean) => void;
  replaced: 'password' | 'authenticator' | null;
  adminFetch: Fetcher;
  restoreSession: () => Promise<string | null>;
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

export function AdminAuthProvider({
  children,
  initialAccessToken = null,
}: {
  children: ReactNode;
  initialAccessToken?: string | null;
}) {
  const [token, setToken] = useState<string | null>(initialAccessToken);
  const [replaced, setReplaced] = useState<'password' | 'authenticator' | null>(null);
  const tokenRef = useRef<string | null>(initialAccessToken);
  tokenRef.current = token;
  const refreshRef = useRef<Promise<string> | null>(null);
  const genRef = useRef(0);
  const restoreRef = useRef<Promise<string | null> | null>(null);
  const restoreBlockedRef = useRef(false);

  const login = useCallback((accessToken: string) => {
    clearLogoutPending('admin');
    setReplaced(null);
    purgeAdminCache();
    genRef.current += 1;
    tokenRef.current = accessToken;
    setToken(accessToken);
  }, []);

  const clear = useCallback(() => {
    purgeAdminCache();
    restoreBlockedRef.current = true;
    genRef.current += 1;
    tokenRef.current = null;
    setToken(null);
  }, []);

  const credentialsReplaced = useCallback(
    (authenticator: boolean) => {
      clear();
      setReplaced(authenticator ? 'authenticator' : 'password');
    },
    [clear],
  );

  // Signing out forgets the token here, then asks the server to revoke the session. A mark in local
  // storage, set before the request and removed when the server confirms, stops a reload from restoring
  // the session.
  const logout = useCallback(async () => {
    clear();
    markLogoutPending('admin');
    try {
      await withRefreshLock(() => adminLogout(), 'cva-admin-refresh');
      clearLogoutPending('admin');
    } catch {
    }
  }, [clear]);

  // A refreshed token is used only if it belongs to the operator who started the refresh. One for a
  // different operator, signed in from another tab, ends this tab's session instead.
  const refresh = useCallback((): Promise<string> => {
    if (!refreshRef.current) {
      const startedGen = genRef.current;
      const startedToken = tokenRef.current;
      refreshRef.current = (async () => {
        try {
          const r = await withRefreshLock(() => adminRefresh(), 'cva-admin-refresh');
          if (genRef.current !== startedGen || !startedToken) throw new SessionSupersededError('local');
          if (!sameSubject(startedToken, r.accessToken)) {
            throw new SessionSupersededError('foreign');
          }
          tokenRef.current = r.accessToken;
          setToken(r.accessToken);
          return r.accessToken;
        } finally {
          refreshRef.current = null;
        }
      })();
    }
    return refreshRef.current;
  }, []);

  // After a page reload, rebuilds the session once from the refresh cookie and accepts only a token
  // carrying the operator role. Never after a sign-out in this page or one the server has not confirmed.
  const restoreSession = useCallback(async (): Promise<string | null> => {
    if (tokenRef.current) return tokenRef.current;
    if (restoreBlockedRef.current) return null;
    if (isLogoutPending('admin')) return null;
    if (!restoreRef.current) {
      const startedGen = genRef.current;
      restoreRef.current = (async () => {
        try {
          const r = await withRefreshLock(() => adminRefresh(), 'cva-admin-refresh');
          const claims = decodeTokenClaims(r.accessToken);
          if (!claims?.sub || claims.role !== 'admin') return null;
          if (genRef.current !== startedGen || tokenRef.current || restoreBlockedRef.current) {
            return tokenRef.current;
          }
          tokenRef.current = r.accessToken;
          setToken(r.accessToken);
          return r.accessToken;
        } catch {
          return null;
        } finally {
          restoreRef.current = null;
        }
      })();
    }
    return restoreRef.current;
  }, []);

  // Every console request carries the operator's token. On an expired token it refreshes once and retries,
  // never under a different operator than the one who sent it, and an answer that arrives after a change
  // of operator is dropped.
  const adminFetch = useCallback(
    async function adminFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
      const current = tokenRef.current;
      if (!current) {
        throw new ApiError(401, 'missing_access_token');
      }
      const startedGen = genRef.current;
      const ownAnswer = <R,>(value: R): R => {
        if (genRef.current !== startedGen) throw new SubjectChangedError();
        return value;
      };
      try {
        return ownAnswer(await apiFetch<T>(path, { ...options, accessToken: current }));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'own_credentials_required') {
          void queryClient.invalidateQueries({ queryKey: ['admin', 'account-role'] });
        }
        if (!(err instanceof ApiError) || err.status !== 401) {
          throw err;
        }
        let accessToken: string;
        try {
          accessToken = await refresh();
        } catch (refreshErr) {
          if (!(refreshErr instanceof SessionSupersededError) || supersededByAnotherTab(refreshErr)) {
            clear();
          }
          throw refreshErr;
        }
        if (!sameSubject(current, tokenRef.current ?? '')) {
          throw new SubjectChangedError();
        }

        try {
          return ownAnswer(await apiFetch<T>(path, { ...options, accessToken }));
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            clear();
          }
          throw retryErr;
        }
      }
    },
    [clear, refresh],
  ) as Fetcher;

  const value = useMemo<AdminAuthValue>(
    () => ({ session: token ? { accessToken: token } : null, login, logout, credentialsReplaced, replaced, adminFetch, restoreSession }),
    [token, login, logout, credentialsReplaced, replaced, adminFetch, restoreSession],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return ctx;
}
