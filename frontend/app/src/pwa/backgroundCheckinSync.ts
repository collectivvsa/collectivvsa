// Sends the offline check-in queue from the service worker when the browser runs a background sync. It
// gets its own access token through the refresh cookie and is never given the page's token.
import { apiFetch, isNetworkFailure } from '../api/client';
import { refreshFor } from '../api/auth';
import { withRefreshLock } from '../api/refreshLock';
import { decodeTokenClaims } from '../api/accessTokenClaims';
import { countAllPendingCheckinsFor, drainPendingCheckins, listPendingCheckins, type CheckinIdentity } from './checkinQueue';
import type { SubjectRole } from '../api/types';

// For each role with queued entries, refreshes that role's session and sends only the entries of the
// account the new token names. If entries of those accounts are still waiting, the sync fails so the
// browser tries again.
export async function drainCheckinQueueInBackground(): Promise<void> {
  const pending = await listPendingCheckins();
  if (pending.length === 0) {
    return;
  }

  const queuedRoles = (['participant', 'organizer'] as SubjectRole[]).filter((role) =>
    pending.some((item) => item.role === role),
  );

  let unreachable: unknown = null;
  const drainedFor: CheckinIdentity[] = [];

  for (const role of queuedRoles) {
    let accessToken: string;
    try {
      accessToken = (await withRefreshLock(() => refreshFor(role))).accessToken;
    } catch (err) {
      if (isNetworkFailure(err)) {
        unreachable = err;
        continue;
      }
      continue;
    }

    const claims = decodeTokenClaims(accessToken);
    if (!claims?.sub) continue;
    const current: CheckinIdentity = {
      sub: claims.sub,
      initiativeId: claims.initiativeId ?? '',
      role: claims.role ?? '',
    };

    await drainPendingCheckins(
      (code) => apiFetch('/participants/checkin/confirm', { body: { code }, accessToken }),
      current,
    );
    drainedFor.push(current);
  }

  if (unreachable) throw unreachable;

  let remaining = 0;
  for (const identity of drainedFor) {
    remaining += await countAllPendingCheckinsFor(identity);
  }
  if (remaining > 0) {
    throw new Error('checkin sync incomplete — entries remain queued');
  }
}
