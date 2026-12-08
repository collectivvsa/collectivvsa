// Fetches the replies and mentions that reference this member in one channel, and dismisses them all at
// once. Dismissing moves the one dismissal time the server keeps for this member in that channel.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { dismissReferences, listReferences, type ReferenceChannel, type ReferenceSummary } from '../../api/references';

export function useReferences(initiativeId: string, channel: ReferenceChannel, enabled = true) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ['references', channel, initiativeId];

  const query = useQuery({
    queryKey,
    queryFn: () => listReferences(authFetch, initiativeId, channel),
    enabled,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const dismiss = useMutation({
    mutationFn: () => dismissReferences(authFetch, initiativeId, channel),
    onMutate: () => {
      const now = new Date().toISOString();
      queryClient.setQueryData<ReferenceSummary>(queryKey, (old) =>
        old ? { ...old, entries: [], total: 0, dismissedAt: now } : old,
      );
    },
    onSettled: invalidate,
  });

  const dismissedAt = query.data?.dismissedAt ?? null;

  return {
    entries: query.data?.entries ?? [],
    total: query.data?.total ?? 0,
    dismissedAt,
    coveredByNote: (createdAt: string | undefined) => {
      if (dismissedAt == null || createdAt == null) return false;
      const at = Date.parse(createdAt);
      const mark = Date.parse(dismissedAt);
      return Number.isFinite(at) && Number.isFinite(mark) && at <= mark;
    },
    isLoading: query.isLoading,
    invalidate,
    dismiss: () => dismiss.mutate(),
    dismissing: dismiss.isPending,
  };
}
