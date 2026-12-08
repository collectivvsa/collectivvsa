// Fetches the organizers' room, or the verified chat of the organizers and the members they verified in
// person, at the dashboard, so its unread count is known on any tab. Only a reader of that channel asks,
// and the server answers no one else.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listRoomPosts, listVerifiedPosts } from '../../api/posts';
import { useAuth } from '../../auth/AuthContext';
import { fetchNewestPage, postsQueryKey } from '../../api/postsCache';
import { useFeedPagination } from '../feed/useFeedPagination';

export function useRoomFeed(
  initiativeId: string,
  enabled: boolean,
  marker: { readAt: string; markRead: (iso: string) => void; unread: number; ready: boolean },
  channel: 'room' | 'verified' = 'room',
) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: postsQueryKey(initiativeId, channel),
    queryFn: () =>
      fetchNewestPage(queryClient, initiativeId, channel, () =>
        channel === 'verified' ? listVerifiedPosts(authFetch, initiativeId) : listRoomPosts(authFetch, initiativeId),
      ),
    enabled,
  });
  const pagination = useFeedPagination(initiativeId, channel);
  const posts = query.data ?? [];
  return {
    posts,
    loadOlder: pagination.loadOlder,
    hasMore: pagination.hasMore,
    isLoadingOlder: pagination.isLoadingOlder,
    loadNewer: pagination.loadNewer,
    hasNewer: pagination.hasNewer,
    isLoadingNewer: pagination.isLoadingNewer,
    loadAround: pagination.loadAround,
    loadNewest: pagination.loadNewest,
    isError: query.isError,
    refetch: () => void query.refetch(),
    readAt: marker.readAt,
    markerReady: marker.ready,
    markRead: marker.markRead,
    unread: marker.unread,
  };
}
