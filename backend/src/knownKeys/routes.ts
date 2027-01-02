// Each member's app keeps a memory of which key each handle writes with, sealed to the member's own key.
// The server stores it under the key now on their record and cannot open it.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { nameSecondHalves, OWN_COPY_PATTERN } from '../secondKeys/repository.js';

export async function registerKnownKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'known-keys-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Returns the caller's own memory, only if it was stored under the key now on their record.
  app.get<{ Params: { id: string } }>('/initiatives/:id/known-keys', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberParticipantId(app.db, request.auth, request.params.id);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const { rows } = await app.db.query<{ locked: string }>(
      `select k.locked from member_known_keys k join participants p on p.id = k.participant_id
        where k.initiative_id = $1 and k.participant_id = $2 and k.public_key = p.public_key`,
      [request.params.id, me],
    );
    return { locked: rows[0]?.locked ?? null };
  });

  // Replaces the caller's memory, stored under the key read from their record in the same statement.
  app.put<{ Params: { id: string }; Body: { locked: string } }>(
    '/initiatives/:id/known-keys',
    {
      schema: {
        body: { type: 'object', required: ['locked'], additionalProperties: false, properties: { locked: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 400_000 } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const { rowCount } = await app.db.query(
        `insert into member_known_keys (initiative_id, participant_id, public_key, locked)
         select $1, p.id, p.public_key, $3 from participants p where p.id = $2 and p.initiative_id = $1 and p.public_key is not null
         on conflict (initiative_id, participant_id)
         do update set public_key = excluded.public_key, locked = excluded.locked, updated_at = now()`,
        [request.params.id, me, request.body.locked],
      );
      if (!rowCount) {
        reply.code(409);
        return { error: 'no_public_key' };
      }
      return { stored: true };
    },
  );

  // Any member may fetch another member's public key by handle, for comparing words with them.
  app.get<{ Params: { id: string; handle: string } }>(
    '/initiatives/:id/members/:handle/public-key',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const { rows } = await app.db.query<{ public_key: string | null }>(
        'select public_key from participants where initiative_id = $1 and handle = $2',
        [request.params.id, request.params.handle],
      );
      if (!rows[0]?.public_key) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      return (await nameSecondHalves(app.db, request.params.id, [{ publicKey: rows[0].public_key }], (r) => r.publicKey))[0];
    },
  );
}
