// The team chat's list of replies to the signed-in operator's messages and mentions of them. Clearing it
// moves a mark kept on the server with the operator's account, so it holds after signing out.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAdminAuth } from './AdminAuthContext';
import { dismissOperatorChatReferences, listOperatorChatReferences } from '../api/admin';

export function useOperatorReferences() {
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const queryKey = ['operator-chat-references'];

  const query = useQuery({
    queryKey,
    queryFn: () => listOperatorChatReferences(adminFetch),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const dismiss = useMutation({
    mutationFn: () => dismissOperatorChatReferences(adminFetch),
    onMutate: () => {
      const now = new Date().toISOString();
      queryClient.setQueryData<Awaited<ReturnType<typeof listOperatorChatReferences>>>(queryKey, (old) =>
        old ? { ...old, entries: [], total: 0, dismissedAt: now } : old,
      );
    },
    onSettled: invalidate,
  });

  const dismissedAt = query.data?.dismissedAt ?? null;

  return {
    entries: query.data?.entries ?? [],
    total: query.data?.total ?? 0,
    invalidate,
    dismiss: () => dismiss.mutate(),
    dismissing: dismiss.isPending,
    coveredByNote: (createdAt: string | undefined) => {
      if (dismissedAt == null || createdAt == null) return false;
      const at = Date.parse(createdAt);
      const mark = Date.parse(dismissedAt);
      return Number.isFinite(at) && Number.isFinite(mark) && at <= mark;
    },
  };
}
