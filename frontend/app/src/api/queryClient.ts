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
