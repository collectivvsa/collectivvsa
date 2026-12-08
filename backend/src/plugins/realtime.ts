// Live updates over WebSocket: the hub that delivers each event only to the sockets its audience allows,
// the throttles that blur when small-group counts change, and a check that closes sockets whose standing
// changed.
import type { FastifyInstance } from 'fastify';
import websocketPlugin from '@fastify/websocket';
import { RealtimeHub } from '../realtime/pubsub.js';
import { publishRealtimeEvent } from '../realtime/publish.js';
import { CheckinBroadcastThrottle } from '../realtime/checkinBroadcastThrottle.js';
import { CoalescingBroadcaster } from '../realtime/coalescingBroadcaster.js';
import { countCheckedIn } from '../participants/repository.js';
import { currentSubjectAuthority } from '../auth/session.js';

const CHECKIN_COALESCE_MS = 1500;
const SOCKET_REVALIDATE_MS = 30_000;
const SMALL_GROUP_JITTER_MIN_MS = 500;
const SMALL_GROUP_JITTER_MAX_MS = 2500;

export async function registerRealtime(app: FastifyInstance, redisUrl: string): Promise<void> {
  await app.register(websocketPlugin);

  const hub = new RealtimeHub(redisUrl);
  app.decorate('realtimeHub', hub);

  // The live check-in count goes only to sockets signed in as the organizer, sent at most once per 1.5
  // seconds per group. Its error log names no group.
  const checkinBroadcastThrottle = new CheckinBroadcastThrottle(CHECKIN_COALESCE_MS, async (initiativeId) => {
    try {
      const count = await countCheckedIn(app.db, initiativeId);
      await publishRealtimeEvent(
        app.redis,
        initiativeId,
        { type: 'checkin_count_updated', checkedInCount: count },
        'organizer',
      );
    } catch (err) {
      app.log.error({ err }, 'failed to broadcast checkin count');
    }
  });
  app.decorate('checkinBroadcastThrottle', checkinBroadcastThrottle);

  // Small-group count changes are sent after a random delay of 0.5 to 2.5 seconds, so they do not line up
  // with the action.
  const realtimeCountThrottle = new CoalescingBroadcaster(SMALL_GROUP_JITTER_MIN_MS, SMALL_GROUP_JITTER_MAX_MS);
  app.decorate('realtimeCountThrottle', realtimeCountThrottle);

  // Asks the database about every socket this server holds, and closes those whose credential or standing
  // has changed.
  const revalidate = async (): Promise<void> => {
    const subjects = hub.liveSubjects();
    if (subjects.length === 0) return;
    const current = await currentSubjectAuthority(app.db, subjects, { km: app.keyManager });
    const closed = hub.closeSupersededSockets(current);
    if (closed > 0) {
      app.log.info({ closed }, 'closed realtime sockets whose credential or authority had changed');
    }
  };
  const revalidateTimer = setInterval(() => {
    revalidate().catch((err: unknown) => {
      app.log.error({ err }, 'failed to revalidate realtime sockets');
    });
  }, SOCKET_REVALIDATE_MS);
  revalidateTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(revalidateTimer);
    checkinBroadcastThrottle.clear();
    realtimeCountThrottle.clear();
    await hub.close();
  });
}
