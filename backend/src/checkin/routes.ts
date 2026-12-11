// Strike check-in. One of the organizers starts it and gets a five-digit code and its QR image. A member
// who enters the code is recorded as checked in, with the time. Attendance is shown only as a count.
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import { contentDekRef } from '../noShortcuts/common.js';
import { isTestEvent, markVerifiedCheckedIn, readVerifiedEvent, verifiedCheckinState } from '../verified/repository.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import {
  findInitiativeById,
  mutateUnlessInitiativeFrozen,
  resumeCheckin,
  rotateCheckinCode,
  startCheckin,
  stopCheckin,
} from '../initiatives/repository.js';
import { markCheckedIn } from '../participants/repository.js';
import { generateCheckinCode } from './code.js';
import { generateCheckinQrPngBase64 } from './qr.js';
import { CHECKIN_MAX_ATTEMPTS, claimCheckinAttempt, clearCheckinAttempts } from './attemptLimiter.js';
import { isCheckinCodeForThisStrike, isCheckinOpen, isCheckinWindowOpen } from './window.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { WRITE_LIMITS, CHECKIN_ROTATE_LIMITS } from '../lib/rateLimits.js';
import { publishCommitted } from '../realtime/publish.js';

// Issuing a fresh code, by rotation or after a code was cleared, draws on one budget per group, shared by
// all the organizers.
const NEW_CODE_BUCKET_PREFIX = 'checkin-rotate';
const newCheckinCodeBucket = (initiativeId: string): string => `ratelimit:${NEW_CODE_BUCKET_PREFIX}:${initiativeId}`;

const confirmSchema = {
  body: {
    type: 'object',
    required: ['code'],
    additionalProperties: false,
    properties: {
      code: { type: 'string', pattern: '^[0-9]{5}$' },
    },
  },
} as const;

interface ConfirmBody {
  code: string;
}

// Codes are compared in constant time.
function codesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export async function registerCheckinRoutes(app: FastifyInstance, config: Config): Promise<void> {
  function isLeadFor(request: { auth?: { role?: string; initiativeId?: string; subjectId?: string } }, initiativeId: string): Promise<boolean> {
    return isLead(app.db, request.auth, initiativeId);
  }

  const confirmRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'checkin-confirm', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Start hands back the strike's code, resuming a pause, or issues one, only within the strike's window,
  // checked again under the group's lock, and refused while the group is frozen, under a legal hold or
  // closing.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/checkin/start',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLeadFor(request, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return { kind: 'revoked' as const };
        const initiative = await findInitiativeById(client, initiativeId, app.keyManager);
        if (!initiative) return { kind: 'gone' as const };
        if (!initiative.strikeDate) return { kind: 'no_strike' as const };
        if (!isCheckinWindowOpen(initiative.strikeDate, initiative.strikeEnd)) return { kind: 'outside_window' as const };
        if (initiative.checkinCode && isCheckinCodeForThisStrike(initiative)) {
          if (!initiative.checkinActive) await resumeCheckin(client, initiativeId);
          return { kind: 'code' as const, code: initiative.checkinCode };
        }
        const replacingCodeVoidedByStrikeMove = initiative.checkinCode !== null;
        if (initiative.checkinStartedAt && !replacingCodeVoidedByStrikeMove) {
          const allowed = await consumeToken(app.redis, newCheckinCodeBucket(initiativeId), CHECKIN_ROTATE_LIMITS);
          if (!allowed) return { kind: 'rate_limited' as const };
        }
        const code = generateCheckinCode();
        await startCheckin(client, initiativeId, code, app.keyManager);
        return { kind: 'code' as const, code };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome.kind === 'no_strike') {
        reply.code(409);
        return { error: 'no_strike_scheduled' };
      }
      if (outcome.kind === 'outside_window') {
        reply.code(409);
        return { error: 'checkin_window_closed' };
      }
      if (outcome.kind === 'gone') {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (outcome.kind === 'rate_limited') {
        reply.code(429);
        return { error: 'too_many_requests' };
      }
      if (outcome.kind === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      await publishCommitted(app.redis, request.log, initiativeId, { type: 'checkin_code_changed' }, 'lead', 'a check-in start');
      return { code: outcome.code, qrCodePngBase64: await generateCheckinQrPngBase64(outcome.code) };
    },
  );

  // Rotation replaces the code while check-in runs, charged to the group's budget after the caller's
  // standing is checked.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/checkin/rotate',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLeadFor(request, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return { kind: 'revoked' as const };
        const initiative = await findInitiativeById(client, initiativeId, app.keyManager);
        if (!initiative?.checkinActive) return { kind: 'not_active' as const };
        if (!(await consumeToken(app.redis, newCheckinCodeBucket(initiativeId), CHECKIN_ROTATE_LIMITS))) {
          return { kind: 'rate_limited' as const };
        }
        const code = generateCheckinCode();
        await rotateCheckinCode(client, initiativeId, code, app.keyManager);
        return { kind: 'code' as const, code };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome.kind === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (outcome.kind === 'not_active') {
        reply.code(400);
        return { error: 'checkin_not_active' };
      }
      if (outcome.kind === 'rate_limited') {
        reply.code(429);
        return { error: 'too_many_requests' };
      }
      await publishCommitted(app.redis, request.log, initiativeId, { type: 'checkin_code_changed' }, 'lead', 'a check-in code rotation');
      return { code: outcome.code, qrCodePngBase64: await generateCheckinQrPngBase64(outcome.code) };
    },
  );

  // One of the organizers sees the running code again, from any device.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/checkin/code',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLeadFor(request, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative?.checkinActive || !initiative.checkinCode) {
        return { code: null, qrCodePngBase64: null };
      }
      return { code: initiative.checkinCode, qrCodePngBase64: await generateCheckinQrPngBase64(initiative.checkinCode) };
    },
  );

  // Stopping pauses check-in and keeps the code.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/checkin/stop',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLeadFor(request, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
        return stopCheckin(client, initiativeId, app.keyManager);
      });
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      await publishCommitted(app.redis, request.log, initiativeId, { type: 'checkin_code_changed' }, 'lead', 'a check-in stop');
      reply.code(204);
    },
  );

  // A member checks in with the code. Each attempt is counted before the code is compared, and the
  // check-in is recorded under the group's lock.
  app.post<{ Body: ConfirmBody }>(
    '/participants/checkin/confirm',
    { schema: confirmSchema, preHandler: [requireAuth(config), confirmRateLimit] },
    async (request, reply) => {
      const { initiativeId } = request.auth ?? {};
      const participantId = initiativeId ? await memberParticipantId(app.db, request.auth, initiativeId) : null;
      if (!initiativeId || participantId === null) {
        reply.code(403);
        return { error: 'participant_only' };
      }

      const pre = await findInitiativeById(app.db, initiativeId, app.keyManager);
      // For a reader of the Verified chat the code may be the verified-only strike's. Anyone else is
      // answered as if no such check-in runs.
      const verifiedOpenFor = async (db: Parameters<typeof canReadVerified>[0]): Promise<string | null> => {
        if (!(await canReadVerified(db, app.keyManager, request.auth, initiativeId))) return null;
        const dekRef = await contentDekRef(db, initiativeId);
        const state = dekRef ? await readVerifiedEvent(db, app.keyManager, initiativeId, 'strike', dekRef) : null;
        if (!state || isTestEvent(state) || !state.checkin || !isCheckinOpen(verifiedCheckinState(state))) return null;
        return state.checkin.code;
      };
      if (!pre || (!isCheckinOpen(pre) && (await verifiedOpenFor(app.db)) === null)) {
        reply.code(400);
        return { error: 'checkin_not_active' };
      }

      const attempts = await claimCheckinAttempt(app.redis, participantId);
      if (attempts > CHECKIN_MAX_ATTEMPTS) {
        reply.code(429);
        return { error: 'too_many_attempts' };
      }

      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const initiative = await findInitiativeById(client, initiativeId, app.keyManager);
        const groupOpen = initiative !== null && isCheckinOpen(initiative) && initiative.checkinCode !== null;
        if (groupOpen && codesMatch(initiative!.checkinCode!, request.body.code)) {
          const checkedInAt = await markCheckedIn(client, initiativeId, participantId, app.keyManager);
          return { kind: 'ok' as const, checkedInAt, group: true };
        }
        const verifiedCode = await verifiedOpenFor(client);
        if (verifiedCode !== null && codesMatch(verifiedCode, request.body.code)) {
          const checkedInAt = await markVerifiedCheckedIn(client, initiativeId, participantId, app.keyManager);
          return { kind: 'ok' as const, checkedInAt, group: false };
        }
        if (!groupOpen && verifiedCode === null) return { kind: 'not_active' as const };
        return { kind: 'incorrect' as const };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome.kind === 'not_active') {
        reply.code(400);
        return { error: 'checkin_not_active' };
      }
      if (outcome.kind === 'incorrect') {
        reply.code(400);
        return { error: 'incorrect_code' };
      }
      try {
        await clearCheckinAttempts(app.redis, participantId);
      } catch (err) {
        request.log.warn({ err }, 'check-in recorded but clearing the attempt counter failed');
      }
      if (outcome.group) app.checkinBroadcastThrottle.schedule(initiativeId);
      return { checkedInAt: outcome.checkedInAt };
    },
  );
}
