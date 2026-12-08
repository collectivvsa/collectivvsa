// The member's list of report follow-ups, asked every 20 seconds while enabled and shared by the screens
// that read it.
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { listReportThreads } from '../../api/support';

const POLL_MS = 20_000;

export const REPORT_THREADS_KEY = ['support', 'report-threads'];

export function useReportThreadList(enabled = true) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: REPORT_THREADS_KEY,
    queryFn: () => listReportThreads(authFetch),
    refetchInterval: POLL_MS,
    enabled,
  });
}
