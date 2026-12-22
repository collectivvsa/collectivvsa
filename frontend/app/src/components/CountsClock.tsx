// The clock on a card whose counts move at the five-minute marks. It reads the wait from the group's
// summary and asks for the counts again when it reaches zero.
import { useQuery } from '@tanstack/react-query';
import { getInitiative } from '../api/initiatives';
import { useCountsRefresh } from '../api/countsRefresh';
import { useOptionalAuth } from '../auth/AuthContext';
import { NextUpdate } from './NextUpdate';

export function CountsClock({
  initiativeId,
  className = '',
  extraLines,
}: {
  initiativeId: string;
  className?: string;
  extraLines?: string[];
}) {
  const auth = useOptionalAuth();
  const { data } = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, auth!.authFetch),
    enabled: auth !== null,
  });
  const refresh = useCountsRefresh(initiativeId);
  return <NextUpdate nextMarkInMs={data?.nextMarkInMs} onMark={refresh} className={className} extraLines={extraLines} />;
}
