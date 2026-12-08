// Routes for a member's own display settings. Both read and write the caller's own member row in the
// group, so no one, the organizers included, can read or change another member's settings.
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { LOCALES } from '../i18n/locale.js';
import { contentDekRef } from '../noShortcuts/common.js';
import { DISPLAY_MODES, readDisplaySettings, THEME_ID_PATTERN, writeDisplaySettings, type DisplaySettings } from './displaySettings.js';

const settingsSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['language', 'mode', 'theme'],
    properties: {
      language: { type: 'string', enum: [...LOCALES] },
      mode: { type: 'string', enum: [...DISPLAY_MODES] },
      theme: { type: 'string', pattern: THEME_ID_PATTERN },
    },
  },
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
} as const;

export async function registerDisplaySettingsRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'display-settings-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  async function ownSeat(auth: Parameters<typeof memberParticipantId>[1], initiativeId: string, reply: FastifyReply) {
    const participantId = await memberParticipantId(app.db, auth, initiativeId);
    if (!participantId) {
      reply.code(403).send({ error: 'not_a_member' });
      return null;
    }
    const dekRef = await contentDekRef(app.db, initiativeId);
    if (!dekRef) {
      reply.code(404).send({ error: 'initiative_not_found' });
      return null;
    }
    return { participantId, dekRef };
  }

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/display-settings',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const seat = await ownSeat(request.auth, request.params.id, reply);
      if (!seat) return reply;
      return { settings: await readDisplaySettings(app.db, km, seat.participantId, seat.dekRef) };
    },
  );

  // Replaces all three settings, rate limited per account. It stays open while terms are owed, and while
  // the group is frozen, as these settings are not part of what the legal-request tools export.
  app.put<{ Params: { id: string }; Body: DisplaySettings }>(
    '/initiatives/:id/display-settings',
    { schema: settingsSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const seat = await ownSeat(request.auth, request.params.id, reply);
      if (!seat) return reply;
      const { language, mode, theme } = request.body;
      if (!(await writeDisplaySettings(app.db, km, seat.participantId, seat.dekRef, { language, mode, theme }))) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      return { settings: { language, mode, theme } };
    },
  );
}
