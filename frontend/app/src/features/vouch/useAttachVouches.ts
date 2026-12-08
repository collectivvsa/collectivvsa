// Attaches a waiting vouch or verification to the member's own seat once its random moment has passed,
// only while the member has the group open.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Fetcher } from '../../api/client';
import { redeemVouch } from '../../api/vouch';
import { deleteVouch, waitingVouches } from './tokenStore';

const RECHECK_MS = 15 * 60 * 1000;

const TERMINAL_ERRORS = new Set(['token_used', 'invalid_token']);

export const waitingVouchesKey = (initiativeId: string) => ['vouch-waiting', initiativeId] as const;

export function useAttachVouches(initiativeId: string, authFetch: Fetcher, enabled: boolean) {
  const queryClient = useQueryClient();
  const busy = useRef(false);
  const [tick, setTick] = useState(0);
  const waiting = useQuery({
    queryKey: waitingVouchesKey(initiativeId),
    queryFn: () => waitingVouches(initiativeId),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
  });

  // One attempt at a time. A token is deleted from this device once the seat has it or the server refuses
  // it for good, and kept on any other answer.
  const attachDue = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    let changed = false;
    try {
      const now = Date.now();
      for (const v of await waitingVouches(initiativeId)) {
        if (v.attachAfter > now || v.id === undefined) continue;
        try {
          await redeemVouch(authFetch, initiativeId, v.vouch);
          await deleteVouch(v.id);
          changed = true;
        } catch (err) {
          if (err instanceof ApiError && TERMINAL_ERRORS.has(err.code)) {
            await deleteVouch(v.id);
            changed = true;
          }
        }
      }
    } finally {
      busy.current = false;
    }
    if (changed) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: waitingVouchesKey(initiativeId) }),
        queryClient.invalidateQueries({ queryKey: ['participant-self'] }),
      ]);
    }
  }, [authFetch, initiativeId, queryClient]);

  const list = waiting.data;
  useEffect(() => {
    if (!enabled || !list || list.length === 0) return;
    void attachDue();
    const next = Math.min(...list.map((v) => v.attachAfter)) - Date.now();
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(1_000, Math.min(next, RECHECK_MS)));
    return () => window.clearTimeout(timer);
  }, [enabled, list, attachDue, tick]);

  return list ?? [];
}
