// The operators' platform-wide messages a signed-in member is shown.
import type { Fetcher } from './client';
import type { Broadcast } from './types';

export function getBroadcasts(fetcher: Fetcher): Promise<Broadcast[]> {
  return fetcher<{ broadcasts: Broadcast[] }>('/broadcasts').then((r) => r.broadcasts);
}
