// Holds one support or team conversation on screen: at most 150 messages at a time, paged both ways, and
// polled every 15 seconds unless the reader is in older messages.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { SupportMessage } from '../../api/types';

export interface ThreadMessage {
  id: string;
  createdAt: string;
}

const PAGE_SIZE = 100;
const POLL_MS = 15_000;

export const MAX_HELD_MESSAGES = 150;

export type SupportThreadFetcher<T extends ThreadMessage = SupportMessage> = (opts: {
  limit: number;
  before?: { createdAt: string; id: string };
  after?: { createdAt: string; id: string };
}) => Promise<T[]>;

export function mergeSupportMessages<T extends ThreadMessage>(a: T[], b: T[]): T[] {
  const map = new Map<string, T>();
  for (const m of a) map.set(m.id, m);
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => {
    const t = new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime();
    if (t !== 0) return t;
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });
}

export function capMessages<T extends ThreadMessage>(list: T[], keep: 'newest' | 'oldest'): T[] {
  if (list.length <= MAX_HELD_MESSAGES) return list;
  return keep === 'newest' ? list.slice(list.length - MAX_HELD_MESSAGES) : list.slice(0, MAX_HELD_MESSAGES);
}

// A message the sender deleted drops out on the next poll instead of staying on screen.
export function reconcileLatestPage<T extends ThreadMessage>(existing: T[], latest: T[]): T[] {
  if (latest.length === 0) return [];
  const windowStart = latest[0];
  const olderThanWindow = (m: T): boolean => {
    const dt = new Date(m.createdAt).getTime() - new Date(windowStart.createdAt).getTime();
    return dt < 0 || (dt === 0 && m.id < windowStart.id);
  };
  return mergeSupportMessages(existing.filter(olderThanWindow), latest);
}

export interface SupportThreadWrite<T extends ThreadMessage = SupportMessage> {
  live: () => boolean;
  set: (update: (existing: T[] | undefined) => T[] | undefined) => boolean;
}

// An answer is written only into the conversation that asked for it, so a late answer cannot land in the
// next member's thread on a shared device.
export function useSupportThread<T extends ThreadMessage = SupportMessage>(
  queryKey: QueryKey,
  fetchPage: SupportThreadFetcher<T>,
  opts?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const [hasMore, setHasMore] = useState(true);
  const [hasNewer, setHasNewer] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [isLoadingNewer, setIsLoadingNewer] = useState(false);
  const inFlight = useRef(false);

  const keyHash = JSON.stringify(queryKey);
  const liveKey = useRef<string | null>(null);
  useEffect(() => {
    liveKey.current = keyHash;
    return () => {
      liveKey.current = null;
    };
  }, [keyHash]);

  const beginWrite = useCallback((): SupportThreadWrite<T> => {
    const startedKey = keyHash;
    const key = queryKey;
    const live = () => liveKey.current === startedKey;
    return {
      live,
      set: (update) => {
        if (!live()) return false;
        queryClient.setQueryData<T[]>(key, update);
        return true;
      },
    };
  }, [queryClient, keyHash]);

  const query = useQuery({
    queryKey,
    enabled: (opts?.enabled ?? true) && !hasNewer,
    refetchInterval: POLL_MS,
    retry: false,
    queryFn: async () => {
      const latest = await fetchPage({ limit: PAGE_SIZE });
      const existing = queryClient.getQueryData<T[]>(queryKey) ?? [];
      return capMessages(reconcileLatestPage(existing, latest), 'newest');
    },
  });

  const messages = query.data ?? [];

  const loadOlder = useCallback((): Promise<void> | undefined => {
    if (inFlight.current || !hasMore) return;
    const current = queryClient.getQueryData<T[]>(queryKey) ?? [];
    const oldest = current[0];
    if (!oldest) return;
    inFlight.current = true;
    setIsLoadingOlder(true);
    const write = beginWrite();
    return fetchPage({ limit: PAGE_SIZE, before: { createdAt: oldest.createdAt, id: oldest.id } })
      .then((older) => {
        if (!write.live()) return;
        if (older.length < PAGE_SIZE) setHasMore(false);
        if (older.length > 0) {
          write.set((ex) => {
            const merged = mergeSupportMessages(ex ?? [], older);
            if (merged.length > MAX_HELD_MESSAGES) setHasNewer(true);
            return capMessages(merged, 'oldest');
          });
        }
      })
      .catch(() => {
      })
      .finally(() => {
        inFlight.current = false;
        setIsLoadingOlder(false);
      });
  }, [beginWrite, fetchPage, hasMore, queryClient, JSON.stringify(queryKey)]);

  const loadNewer = useCallback(() => {
    if (inFlight.current || !hasNewer) return;
    const current = queryClient.getQueryData<T[]>(queryKey) ?? [];
    const newest = current[current.length - 1];
    if (!newest) return;
    inFlight.current = true;
    setIsLoadingNewer(true);
    const write = beginWrite();
    void fetchPage({ limit: PAGE_SIZE, after: { createdAt: newest.createdAt, id: newest.id } })
      .then((newer) => {
        if (!write.live()) return;
        if (newer.length < PAGE_SIZE) setHasNewer(false);
        if (newer.length > 0) {
          write.set((ex) => {
            const merged = mergeSupportMessages(ex ?? [], newer);
            if (merged.length > MAX_HELD_MESSAGES) setHasMore(true);
            return capMessages(merged, 'newest');
          });
        }
      })
      .catch(() => {
      })
      .finally(() => {
        inFlight.current = false;
        setIsLoadingNewer(false);
      });
  }, [beginWrite, fetchPage, hasNewer, queryClient, JSON.stringify(queryKey)]);

  const loadNewest = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsLoadingNewer(true);
    const write = beginWrite();
    try {
      const latest = await fetchPage({ limit: PAGE_SIZE });
      if (!write.set(() => latest)) return;
      setHasNewer(false);
      setHasMore(latest.length >= PAGE_SIZE);
    } catch {
    } finally {
      inFlight.current = false;
      setIsLoadingNewer(false);
    }
  }, [beginWrite, fetchPage]);

  const toPresent = useCallback(async () => {
    if (hasNewer) await loadNewest();
  }, [hasNewer, loadNewest]);

  return { messages, loadOlder, loadNewer, loadNewest, toPresent, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query };
}
