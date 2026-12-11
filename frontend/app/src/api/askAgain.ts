// After a live event, a page being looked at asks again for the view it changed. A hidden page only notes
// the view as out of date and asks when it is shown, so a page left open in the background sends nothing.
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { setVisibleTimeout } from '../lib/visibleTimers';

export const GROUP_SPREAD_MS = 5_000;

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function askAgain(queryClient: QueryClient, queryKey: QueryKey, spreadMs = 0): void {
  if (hidden() || spreadMs > 0) void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
  if (hidden()) return;
  if (spreadMs <= 0) {
    void queryClient.invalidateQueries({ queryKey });
    return;
  }
  setVisibleTimeout(() => void queryClient.refetchQueries({ queryKey, type: 'active' }), Math.floor(Math.random() * spreadMs));
}
