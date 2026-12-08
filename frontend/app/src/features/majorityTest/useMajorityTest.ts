// The group's running structure test, read from the group summary the dashboard already holds.
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getInitiative } from '../../api/initiatives';
import type { MajorityTestSummary } from '../../api/types';

export function useMajorityTest(initiativeId: string): MajorityTestSummary | null {
  const { authFetch } = useAuth();
  const { data } = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, authFetch),
  });
  return data?.majorityTest ?? null;
}
