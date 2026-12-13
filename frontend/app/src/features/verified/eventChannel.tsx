// Tells the shared event controls whether they serve the group's own event or the verified-only one, so
// they call its routes.
import { createContext, useContext, type ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { verifiedEventsKey, type VerifiedEventKind, type VerifiedEventsView } from '../../api/verifiedEvents';

const VerifiedEventContext = createContext(false);

export function VerifiedEventProvider({ children }: { children: ReactNode }) {
  return <VerifiedEventContext.Provider value={true}>{children}</VerifiedEventContext.Provider>;
}

export function useVerifiedEvent(): boolean {
  return useContext(VerifiedEventContext);
}

export function refreshVerifiedEvents(queryClient: QueryClient, initiativeId: string): void {
  void queryClient.invalidateQueries({ queryKey: verifiedEventsKey(initiativeId) });
}

export function endVerifiedEventHere(queryClient: QueryClient, initiativeId: string, kind: VerifiedEventKind): void {
  queryClient.setQueryData<VerifiedEventsView>(verifiedEventsKey(initiativeId), (old) => (old ? { ...old, [kind]: null } : old));
  refreshVerifiedEvents(queryClient, initiativeId);
}
