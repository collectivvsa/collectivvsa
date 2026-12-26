// The unread count on a console chat's tab: others' messages newer than this browser's read mark, asked for every
// 15 seconds.
import { useQuery } from '@tanstack/react-query';
import { listOperatorChat, type ChatRoom } from '../api/admin';
import { countUnread, peekReadMarker } from '../features/feed/useReadMarker';
import { useAdminAuth } from './AdminAuthContext';
import { chatKey, chatReadKey } from './chatRoom';

const REFETCH_MS = 15_000;

export function useUnreadChat(room: ChatRoom): number {
  const { adminFetch } = useAdminAuth();
  const recent = useQuery({
    queryKey: [...chatKey(room), 'recent'],
    queryFn: () => listOperatorChat(adminFetch, room, { limit: 50 }),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  return countUnread(
    recent.data ?? [],
    peekReadMarker(chatReadKey(room)),
    (m) => m.createdAt,
    (m) => !m.own,
  );
}
