// Sends the strike commitment total to the whole group after any change. In a group of fewer than five
// members it goes after a random delay, and where counts are snapshotted it is not sent.
import type { FastifyInstance } from 'fastify';
import { countStrikeCommitments } from '../initiatives/repository.js';
import { countParticipants } from '../participants/repository.js';
import { SMALL_GROUP_THRESHOLD } from '../lib/smallGroup.js';
import { publishCommitted, publishRealtimeEvent } from '../realtime/publish.js';

export async function broadcastStrikeCommitmentCount(app: FastifyInstance, initiativeId: string): Promise<number> {
  const [count, participants] = await Promise.all([countStrikeCommitments(app.db, initiativeId), countParticipants(app.db, initiativeId)]);
  if (participants >= SMALL_GROUP_THRESHOLD) {
    await publishCommitted(app.redis, app.log, initiativeId, { type: 'strike_commitment_updated', count }, 'all', 'strike commitment');
  } else {
    app.realtimeCountThrottle.schedule(`${initiativeId}:strike-commit`, async () => {
      const latest = await countStrikeCommitments(app.db, initiativeId);
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'strike_commitment_updated', count: latest }, 'all');
    });
  }
  return count;
}
