// Tells the shared event controls whether they serve the group's own event or the verified-only one, so
// they call its routes.
import { createContext, useContext, type ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { verifiedEventsKey } from '../../api/verifiedEvents';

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
