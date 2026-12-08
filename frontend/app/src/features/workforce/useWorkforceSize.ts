// The group's workforce estimate, read from the group summary the dashboard already holds.
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getInitiative } from '../../api/initiatives';

export function useWorkforceSize(initiativeId: string): number | null {
  const { authFetch } = useAuth();
  const { data } = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, authFetch),
  });
  const size = data?.estimatedUnitSize;
  return typeof size === 'number' && size > 0 ? size : null;
}
