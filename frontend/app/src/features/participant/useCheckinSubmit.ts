// Sends a member's check-in code, or keeps it in this device's IndexedDB queue when offline, bound to the
// signed-in account and to this strike's check-in.
import { useCallback, useEffect, useState } from 'react';
import { useAuth, type Session } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { confirmCheckin, confirmCheckinAs } from '../../api/checkin';
import {
  countPendingCheckinsFor,
  drainPendingCheckins,
  enqueueCheckin,
  takeCheckinOutcomesFor,
  type CheckinIdentity,
} from '../../pwa/checkinQueue';
import type { CheckinConfirmResult } from '../../api/types';

// A queued check-in carries the account it was made under: its subject, group and role. Without one,
// nothing is queued.
function checkinIdentity(session: Session | null): CheckinIdentity | null {
  if (!session) return null;
  const sub = decodeTokenClaims(session.accessToken)?.sub;
  if (!sub) return null;
  return { sub, initiativeId: session.initiativeId, role: session.role };
}

export type CheckinSubmitResult =
  | { status: 'confirmed'; checkedInAt: string | null }
  | { status: 'queued' }
  | { status: 'error'; error: ApiError };

function registerBackgroundSync(): void {
  if (!('serviceWorker' in navigator) || !('SyncManager' in window)) return;
  if (!navigator.serviceWorker.controller) return;
  navigator.serviceWorker.ready
    .then((registration) => {
      const withSync = registration as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } };
      return withSync.sync?.register('checkin-sync');
    })
    .catch(() => {
    });
}

// Only a five-digit code is ever queued, since the server refuses any other.
const CHECKIN_CODE_RE = /^[0-9]{5}$/;

// Only entries the signed-in account queued are sent, through a sender bound to that account. Another
// account's entries are left in place.
export function useCheckinSubmit(session?: string): {
  submit: (code: string) => Promise<CheckinSubmitResult>;
  pendingCount: number;
  lastBackgroundConfirmation: CheckinConfirmResult | null;
  lastBackgroundRejection: ApiError | null;
} {
  const { authFetch, authFetchAs, session: authSession } = useAuth();
  const [pendingCount, setPendingCount] = useState(0);
  const [lastBackgroundConfirmation, setLastBackgroundConfirmation] = useState<CheckinConfirmResult | null>(null);
  const [lastBackgroundRejection, setLastBackgroundRejection] = useState<ApiError | null>(null);

  const refreshPendingCount = useCallback(() => {
    countPendingCheckinsFor(checkinIdentity(authSession), session)
      .then(setPendingCount)
      .catch(() => setPendingCount(0));
  }, [authSession, session]);

  const consumeOutcomes = useCallback(() => {
    takeCheckinOutcomesFor(checkinIdentity(authSession), session)
      .then((outcomes) => {
        const confirmed = outcomes.filter((o) => o.status === 'confirmed');
        const rejected = outcomes.filter((o) => o.status === 'rejected');
        if (confirmed.length > 0) {
          setLastBackgroundConfirmation(confirmed[confirmed.length - 1]!.result as CheckinConfirmResult);
        }
        if (rejected.length > 0) {
          const last = rejected[rejected.length - 1]!;
          setLastBackgroundRejection(new ApiError(400, last.errorCode ?? 'generic'));
        }
      })
      .catch(() => {
      });
  }, [authSession, session]);

  const drain = useCallback(() => {
    const owner = checkinIdentity(authSession);
    drainPendingCheckins((code) => confirmCheckinAs(authFetchAs, owner, code), owner)
      .catch(() => {
      })
      .finally(() => {
        consumeOutcomes();
        refreshPendingCount();
      });
  }, [authFetchAs, authSession, consumeOutcomes, refreshPendingCount]);

  useEffect(() => {
    refreshPendingCount();
    consumeOutcomes();
    drain();
    window.addEventListener('online', drain);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') consumeOutcomes();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', drain);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [drain, refreshPendingCount, consumeOutcomes]);

  const queueForLater = useCallback(
    async (code: string, identity: CheckinIdentity): Promise<CheckinSubmitResult> => {
      if (!CHECKIN_CODE_RE.test(code)) {
        return { status: 'error', error: new ApiError(400, 'incorrect_code') };
      }
      try {
        await enqueueCheckin(code, identity, session);
      } catch {
        return { status: 'error', error: new ApiError(0, 'checkin_queue_unavailable') };
      }
      registerBackgroundSync();
      refreshPendingCount();
      return { status: 'queued' };
    },
    [refreshPendingCount, session],
  );

  const submit = useCallback(
    async (code: string): Promise<CheckinSubmitResult> => {
      const identity = checkinIdentity(authSession);
      if (!identity) {
        return { status: 'error', error: new ApiError(401, 'missing_access_token') };
      }

      if (!navigator.onLine) {
        return queueForLater(code, identity);
      }

      try {
        const result = await confirmCheckin(authFetch, code);
        return { status: 'confirmed', checkedInAt: result.checkedInAt };
      } catch (err) {
        const isNetworkError = err instanceof ApiError && (err.code === 'network_error' || err.status === 0);
        if (err instanceof ApiError && !isNetworkError) {
          return { status: 'error', error: err };
        }
        return queueForLater(code, identity);
      }
    },
    [authFetch, authSession, queueForLater],
  );

  return { submit, pendingCount, lastBackgroundConfirmation, lastBackgroundRejection };
}
