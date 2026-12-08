// The app's one cache of server answers, held in memory only. Answers count as stale at once and are
// fetched again, and the cache is emptied at every change of session.
import { MutationCache, QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['initiative'] });
    },
  }),
  defaultOptions: {
    queries: { staleTime: 0, refetchOnWindowFocus: true, retry: false },
  },
});
