// The organizers' names for the @ picker, so they can be mentioned before they have posted. When the
// server lists their sealed names, each is offered once it opens and checks.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { listLeadNames } from '../../api/references';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';
import { useOpenedTexts } from '../../crypto/openedTexts';

export function useLeadNames(initiativeId: string) {
  const { authFetch } = useAuth();
  const query = useQuery({
    queryKey: ['lead-names', initiativeId],
    queryFn: () => listLeadNames(authFetch, initiativeId),
    staleTime: 5 * 60 * 1000,
  });
  const names = useOpenedNames();
  const texts = useOpenedTexts();
  const data = query.data;
  return useMemo(
    () => (data?.leads ? data.leads.flatMap((l) => { const n = shownName(l.name, l.username, ON_RECORD); return n ? [n] : []; }) : (data?.names ?? [])),
    [data, names, texts],
  );
}
