// A case's log in the operator console: the newest messages, and older ones on request, a page at a time.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SupportMessage } from '../api/types';

export interface CaseLogPage {
  messages: SupportMessage[];
  earlier?: string | null;
}

const byMoment = (a: SupportMessage, b: SupportMessage) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

export function useCaseLog(
  queryKey: readonly unknown[],
  fetchPage: (before?: string) => Promise<CaseLogPage>,
  options: { enabled?: boolean; refetchInterval?: number | false } = {},
) {
  const newest = useQuery({ queryKey, queryFn: () => fetchPage(), enabled: options.enabled, refetchInterval: options.refetchInterval, retry: false });
  const [held, setHeld] = useState<{ byId: Map<string, SupportMessage>; earlier: string | null } | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const fresh = newest.data;

  useEffect(() => {
    if (!fresh) return;
    setHeld((prev) => {
      if (!prev) return prev;
      const byId = new Map(prev.byId);
      const from = fresh.messages[0];
      if (from) {
        const present = new Set(fresh.messages.map((m) => m.id));
        for (const [id, m] of byId) if (byMoment(m, from) >= 0 && !present.has(id)) byId.delete(id);
      }
      for (const m of fresh.messages) byId.set(m.id, m);
      return { byId, earlier: prev.earlier };
    });
  }, [fresh]);

  const earlier = held ? held.earlier : (fresh?.earlier ?? null);
  const loadEarlier = useCallback(async () => {
    if (!earlier || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const page = await fetchPage(earlier);
      setHeld((prev) => {
        const byId = new Map(prev?.byId ?? (fresh?.messages ?? []).map((m) => [m.id, m]));
        for (const m of page.messages) byId.set(m.id, m);
        return { byId, earlier: page.earlier ?? null };
      });
    } catch {
    } finally {
      setLoadingEarlier(false);
    }
  }, [earlier, fetchPage, fresh, loadingEarlier]);

  const messages = useMemo(
    () => (held ? [...held.byId.values()].sort(byMoment) : (fresh?.messages ?? [])),
    [held, fresh],
  );
  return { messages, hasEarlier: Boolean(earlier), loadEarlier, loadingEarlier, query: newest };
}
