// How far this member has read in each chat, which sets the unread badges and the "New messages" line.
// Kept on the server for this member, with a copy in this browser's local storage that every session
// change clears.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getReadMarkers, postReadMarkers, type ReadChannel, type ReadState, type UnreadCounts } from '../../api/readMarkers';

const EPOCH = '1970-01-01T00:00:00.000Z';
const CHANNELS: ReadChannel[] = ['feed', 'room', 'support', 'reportThreads', 'team', 'verified', 'professional'];

const storageKey = (channel: ReadChannel, initiativeId: string) =>
  channel === 'feed' ? `read:feed:${initiativeId}` : `read:${channel}:${initiativeId}`;

const FLUSH_AFTER_MS = 1_500;

function readLocal(channel: ReadChannel, initiativeId: string): string {
  try {
    return localStorage.getItem(storageKey(channel, initiativeId)) ?? EPOCH;
  } catch {
    return EPOCH;
  }
}

function writeLocal(channel: ReadChannel, initiativeId: string, iso: string): void {
  try {
    localStorage.setItem(storageKey(channel, initiativeId), iso);
  } catch {
  }
}

export function useInitiativeReadMarkers(initiativeId: string): Record<
  ReadChannel,
  { readAt: string; markRead: (iso: string) => void; unread: number; ready: boolean }
> & {
  refresh: () => void;
} {
  const { authFetch } = useAuth();
  const [local, setLocal] = useState<Record<ReadChannel, string>>(() => ({
    feed: readLocal('feed', initiativeId),
    room: readLocal('room', initiativeId),
    support: readLocal('support', initiativeId),
    reportThreads: readLocal('reportThreads', initiativeId),
    team: readLocal('team', initiativeId),
    verified: readLocal('verified', initiativeId),
    professional: readLocal('professional', initiativeId),
  }));

  // The server's read times and unread counts are asked for every 15 seconds. For each chat, the later of
  // the server's time and this browser's counts.
  const server = useQuery({
    queryKey: ['read-markers', initiativeId],
    queryFn: () => getReadMarkers(authFetch, initiativeId),
    refetchInterval: 15_000,
  });

  useEffect(() => {
    const data = server.data;
    if (!data) return;
    setLocal((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const channel of CHANNELS) {
        const remote = data[channel] ?? EPOCH;
        if (remote > next[channel]) {
          next[channel] = remote;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [server.data]);

  const [unread, setUnread] = useState<UnreadCounts>({ feed: 0, room: 0, support: 0, reportThreads: 0, team: 0, verified: 0, professional: 0 });
  useEffect(() => {
    if (server.data?.unread) setUnread(server.data.unread);
  }, [server.data]);

  // Reading only ever moves a time forward. The newest time per chat is sent after a short pause, and at
  // once when the tab is hidden or closed.
  const pending = useRef<Partial<Record<ReadChannel, string>>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(
    (keepalive = false) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const body = pending.current;
      pending.current = {};
      if (Object.keys(body).length === 0) return;
      void postReadMarkers(authFetch, initiativeId, body, keepalive)
        .then((res) => { if (res?.unread) setUnread(res.unread); })
        .catch(() => undefined);
    },
    [authFetch, initiativeId],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    const onPageHide = () => flush(true);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      flush();
    };
  }, [flush]);

  const markRead = useCallback(
    (channel: ReadChannel) => (iso: string) => {
      if (!iso) return;
      setLocal((prev) => {
        if (iso <= prev[channel]) return prev;
        writeLocal(channel, initiativeId, iso);
        pending.current = { ...pending.current, [channel]: iso };
        if (!timer.current) timer.current = setTimeout(() => flush(), FLUSH_AFTER_MS);
        return { ...prev, [channel]: iso };
      });
    },
    [flush, initiativeId],
  );

  const ready = server.isSuccess || server.isError;

  const refresh = useCallback(() => void server.refetch(), [server]);

  const markers = useMemo(() => {
    const fromServer: ReadState | Record<ReadChannel, null> =
      server.data ?? { feed: null, room: null, support: null, reportThreads: null, team: null, verified: null, professional: null };
    const out = {} as Record<ReadChannel, { readAt: string; markRead: (iso: string) => void; unread: number; ready: boolean }>;
    for (const channel of CHANNELS) {
      const remote = fromServer[channel] ?? EPOCH;
      out[channel] = {
        readAt: remote > local[channel] ? remote : local[channel],
        markRead: markRead(channel),
        unread: unread[channel] ?? 0,
        ready,
      };
    }
    return out;
  }, [server.data, local, markRead, unread, ready]);

  return { ...markers, refresh };
}
