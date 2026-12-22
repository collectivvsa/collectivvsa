// At each five-minute mark the screens that show counts ask for them again.
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const COUNT_QUERY_ROOTS = new Set([
  'initiative',
  'posts',
  'room-posts',
  'verified-posts',
  'lead-context',
  'strike-shifts',
  'participants',
  'members',
  'ladder',
  'areas',
  'participation',
  'verified-events',
]);

export function useCountsRefresh(initiativeId: string): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries(
      { predicate: (query) => COUNT_QUERY_ROOTS.has(String(query.queryKey[0])) && query.queryKey[1] === initiativeId },
      { cancelRefetch: false },
    );
  }, [queryClient, initiativeId]);
}
