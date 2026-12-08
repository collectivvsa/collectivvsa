// The organizer's own name as their own screens show it: from their own member record, and from the
// group's summary until that record has loaded.
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getInitiative } from '../../api/initiatives';
import { getSelf } from '../../api/participants';
import { ON_RECORD, useShownName } from '../../crypto/openedNames';
import { useMyName } from '../e2ee/useMyName';

export function useOrganizerOwnName(initiativeId: string): string | null {
  const { authFetch } = useAuth();
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });
  const initiativeQuery = useQuery({ queryKey: ['initiative', initiativeId], queryFn: () => getInitiative(initiativeId, authFetch) });
  const own = useMyName(selfQuery.data, initiativeId);
  const summary = useShownName(initiativeQuery.data?.organizerName, initiativeQuery.data?.organizerUsername ?? null, ON_RECORD);
  return own ?? summary;
}
