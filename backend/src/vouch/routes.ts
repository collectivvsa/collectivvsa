// Groups without work-account verification, joining with the invite code alone, the join puzzle, and the
// main organizer's joining settings.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, isMainOrganizer } from '../auth/lead.js';
import { issueSignupToken } from '../auth/signupToken.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { IN_PERSON_CREATE_IP_LIMITS, INVITE_CODE_CHANGE_LIMITS, OPEN_JOIN_IP_LIMITS, ORGANIZER_BROADCAST_LIMITS } from '../lib/rateLimits.js';
import { policyAssentIncomplete, policyAssentMismatch } from '../lib/policyAssent.js';
import { createInitiativeWithOrganizer, organizerCredentialRefusal } from '../initiatives/createWithOrganizer.js';
import { organizerKeysSchema, type OrganizerKeys } from '../auth/e2eeCredential.js';
import { changeInviteEnding, findInitiativeById, mutateUnlessInitiativeFrozen, updateJoiningSettings, type Initiative } from '../initiatives/repository.js';
import { INVITE_CODE_NOT_CURRENT, inviteEndingProperty, isCurrentCode } from '../initiatives/inviteEnding.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import type { insertPost } from '../posts/repository.js';
import { insertCodeIsEnoughOffNotice, insertCodeIsEnoughOnNotice, insertInviteCodeChangedNotice } from './joiningNotices.js';
import { publishRealtimeEvent } from '../realtime/publish.js';
import { PREPARED_MESSAGE_BYTES, tokenHash, verifyToken } from './blind.js';
import { isAcceptedEpoch } from './epoch.js';
import { readPublicKey } from './keys.js';
import {
  claimBurstNotice,
  codeJoinsLastHour,
  difficultyFor,
  isBurst,
  issuePuzzle,
  puzzleSecret,
  puzzleValid,
  recordCodeJoin,
  spendPuzzle,
} from './puzzle.js';
import { enqueueNotificationDigest } from '../notifications/queue.js';
import { PUBLIC_SUMMARY_LIMITS } from '../lib/rateLimits.js';

// A code-only join is refused once the group holds 3,000 seats. Past that, only a one-time join pass from
// a vouch gets in, in a group that vouches.
export const SEATS_PER_OPEN_GROUP = 3000;

const createSchema = {
  body: {
    type: 'object',
    required: ['title', 'ageAttested', 'usAttested', 'acceptTerms'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      hasExistingUnion: { type: 'boolean' },
      ageAttested: { type: 'boolean' },
      usAttested: { type: 'boolean' },
      acceptTerms: { type: 'boolean' },
      acceptedPolicyVersion: { type: 'string', minLength: 1, maxLength: 100 },
      acceptedPolicyTextSha256: { type: 'string', minLength: 64, maxLength: 64 },
      acceptedPolicyLanguage: { type: 'string', minLength: 2, maxLength: 16 },
      organizerCredential: organizerKeysSchema,
    },
  },
} as const;

interface CreateBody {
  title: string;
  hasExistingUnion?: boolean;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
  organizerCredential?: OrganizerKeys;
}

const joiningSchema = {
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      codeIsEnough: { type: 'boolean' },
      codeJoinPaused: { type: 'boolean' },
      postingConfirmedOnly: { type: 'boolean' },
    },
  },
} as const;

const codeJoinSchema = {
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['puzzle'],
    properties: {
      inviteEnding: inviteEndingProperty,
      puzzle: {
        type: 'object',
        required: ['salt', 'difficulty', 'expires', 'mac', 'nonce'],
        additionalProperties: false,
        properties: {
          salt: { type: 'string', minLength: 1, maxLength: 64 },
          difficulty: { type: 'integer' },
          expires: { type: 'integer' },
          mac: { type: 'string', minLength: 1, maxLength: 128 },
          nonce: { type: 'string', minLength: 1, maxLength: 32 },
        },
      },
      joinPass: {
        type: 'object',
        required: ['epoch', 'message', 'signature'],
        additionalProperties: false,
        properties: {
          epoch: { type: 'integer' },
          message: { type: 'string', minLength: 1, maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' },
          signature: { type: 'string', minLength: 1, maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' },
        },
      },
    },
  },
} as const;

interface CodeJoinBody {
  inviteEnding?: string;
  puzzle: { salt: string; difficulty: number; expires: number; mac: string; nonce: string };
  joinPass?: { epoch: number; message: string; signature: string };
}

interface JoiningBody {
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  postingConfirmedOnly?: boolean;
}

export async function registerVouchRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const createRateLimit = rateLimit(app.redis, [{ keyPrefix: 'in-person-create:ip', limits: IN_PERSON_CREATE_IP_LIMITS, identify: byIp }]);
  const codeJoinRateLimit = rateLimit(app.redis, [{ keyPrefix: 'code-join:ip', limits: OPEN_JOIN_IP_LIMITS, identify: byIp }]);
  const settingsRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'joining-settings', limits: ORGANIZER_BROADCAST_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Creates a group with no work-account proof: the workplace it names is not checked. The organizer's
  // seat gets an identity fingerprint made from random bytes, nothing about them.
  app.post<{ Body: CreateBody }>('/initiatives/in-person', { schema: createSchema, preHandler: createRateLimit }, async (request, reply) => {
    const { title, hasExistingUnion, ageAttested, usAttested, acceptTerms, acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage } =
      request.body;
    if (ageAttested !== true || usAttested !== true || acceptTerms !== true) {
      reply.code(400);
      return { error: 'attestations_required' };
    }
    const assentClaim = { acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage };
    const incomplete = policyAssentIncomplete(config, assentClaim);
    if (incomplete) {
      reply.code(400);
      return incomplete;
    }
    const mismatch = policyAssentMismatch(config, assentClaim);
    if (mismatch) {
      reply.code(409);
      return mismatch;
    }
    const credentialRefused = await organizerCredentialRefusal(app, request.body.organizerCredential, { required: true });
    if (credentialRefused) {
      reply.code(credentialRefused.status);
      return { error: credentialRefused.error };
    }
    const created = await createInitiativeWithOrganizer(
      app,
      config,
      reply,
      { title, domain: '', verificationMethod: 'in_person', hasExistingUnion: hasExistingUnion ?? false },
      {
        policyVersion: acceptedPolicyVersion ?? null,
        policyTextSha256: acceptedPolicyTextSha256 ?? null,
        policyTextLanguage: acceptedPolicyLanguage ?? null,
      },
      { value: randomBytes(32).toString('hex') },
      request.body.organizerCredential!,
    );
    reply.code(201);
    return created;
  });

  const puzzleKey = puzzleSecret(config.jwtSigningSecret);
  const puzzleRateLimit = rateLimit(app.redis, [{ keyPrefix: 'join-puzzle:ip', limits: PUBLIC_SUMMARY_LIMITS, identify: byIp }]);

  // The puzzle is offered only where a code-only join would be accepted.
  const puzzleFor = async (initiativeId: string, inviteEnding: string | undefined, reply: FastifyReply) => {
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    if (!isCurrentCode(initiative, inviteEnding)) {
      reply.code(403);
      return { error: INVITE_CODE_NOT_CURRENT };
    }
    if (!initiative.codeIsEnough) {
      reply.code(403);
      return { error: 'code_join_unavailable' };
    }
    if (initiative.codeJoinPaused) {
      reply.code(403);
      return { error: 'code_join_paused' };
    }
    const joins = await codeJoinsLastHour(app.redis, initiative.id);
    return { ...issuePuzzle(puzzleKey, initiative.id, difficultyFor(joins)), slow: isBurst(joins) };
  };
  app.get<{ Params: { id: string } }>('/initiatives/:id/join-puzzle', { preHandler: puzzleRateLimit }, (request, reply) =>
    puzzleFor(request.params.id, undefined, reply),
  );
  // The same puzzle for a group whose invite code was changed, with the current code in the body and not in
  // the address.
  app.post<{ Params: { id: string }; Body: { inviteEnding?: string } }>(
    '/initiatives/:id/join-puzzle',
    {
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
        body: { type: 'object', additionalProperties: false, properties: { inviteEnding: inviteEndingProperty } },
      },
      preHandler: puzzleRateLimit,
    },
    (request, reply) => puzzleFor(request.params.id, request.body.inviteEnding, reply),
  );

  // A code-only join, refused for a code that is not the current one, and while joining with the code is off
  // or paused or the group is frozen, held or closing. The solved puzzle is checked and spent once.
  app.post<{ Params: { id: string }; Body: CodeJoinBody }>('/initiatives/:id/code-join', { schema: codeJoinSchema, preHandler: codeJoinRateLimit }, async (request, reply) => {
    const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    if (!isCurrentCode(initiative, request.body.inviteEnding)) {
      reply.code(403);
      return { error: INVITE_CODE_NOT_CURRENT };
    }
    if (!initiative.codeIsEnough) {
      reply.code(403);
      return { error: 'code_join_unavailable' };
    }
    if (initiative.codeJoinPaused) {
      reply.code(403);
      return { error: 'code_join_paused' };
    }
    if (initiative.frozen || initiative.legalHold || initiative.closeRequestedAt !== null || initiative.status === 'closing') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    const puzzle = request.body.puzzle;
    if (!puzzleValid(puzzleKey, initiative.id, puzzle) || !(await spendPuzzle(app.redis, puzzle))) {
      reply.code(400);
      return { error: 'puzzle_invalid' };
    }
    const { rows: seats } = await app.db.query<{ n: string }>('select count(*) as n from participants where initiative_id = $1', [initiative.id]);
    if (Number(seats[0]?.n ?? '0') >= SEATS_PER_OPEN_GROUP) {
      const pass = request.body?.joinPass;
      const message = pass ? Buffer.from(pass.message, 'base64url') : null;
      const signature = pass ? Buffer.from(pass.signature, 'base64url') : null;
      const publicKey = pass && initiative.verificationMethod === 'in_person' && isAcceptedEpoch(pass.epoch)
        ? await readPublicKey(app.db, initiative.id, pass.epoch, 'join_pass')
        : null;
      const valid =
        pass && message && signature && publicKey &&
        message.length === PREPARED_MESSAGE_BYTES && verifyToken(publicKey, message, signature);
      if (!valid || !pass || !message) {
        reply.code(409);
        return { error: 'initiative_full', limit: SEATS_PER_OPEN_GROUP };
      }
      const spent = await app.db.query(
        'insert into join_pass_spent (initiative_id, epoch, pass_hash) values ($1, $2, $3) on conflict do nothing',
        [initiative.id, pass.epoch, tokenHash(message)],
      );
      if ((spent.rowCount ?? 0) === 0) {
        reply.code(409);
        return { error: 'initiative_full', limit: SEATS_PER_OPEN_GROUP };
      }
    }
    // The new seat's identity fingerprint is an HMAC of 32 random bytes, derived from nothing about the
    // person, so it matches no email address.
    const identityKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiative.id);
    const digest = computeIdentityDigest(identityKey, randomBytes(32).toString('hex'));
    const signupToken = await issueSignupToken(app.redis, { initiativeId: initiative.id, digest, method: 'code', inviteEnding: initiative.inviteEnding });
    // Each code-only join is counted in Redis toward the next puzzle's difficulty, and a burst queues one
    // notice.
    try {
      await recordCodeJoin(app.redis, initiative.id);
      const joins = await codeJoinsLastHour(app.redis, initiative.id);
      if (isBurst(joins) && (await claimBurstNotice(app.redis, initiative.id))) {
        await enqueueNotificationDigest(app.notificationQueue, { initiativeId: initiative.id, kind: 'code_join_burst' });
      }
    } catch (err) {
      app.log.warn({ err }, 'code-only join counted or noticed late');
    }
    reply.code(201);
    return { signupToken };
  });

  const announce = async (initiativeId: string, notice: Awaited<ReturnType<typeof insertPost>>): Promise<void> => {
    const { authorParticipantId: _omit, ...rest } = notice;
    void _omit;
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: { ...rest, agreeCount: 0, iAgreed: false, hasImage: false } }, 'all');
    } catch (err) {
      app.log.warn({ err }, 'joining notice committed but the realtime publish failed');
    }
  };

  // Only the main organizer changes a leaked invite code, up to three times a day. The old code stops letting
  // anyone join, and a notice in the feed tells every member, without showing the new code.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/invite-code/change',
    { preHandler: [requireAuth(config), settingsRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return { kind: 'revoked' as const };
        if (!(await consumeToken(app.redis, `ratelimit:invite-code-change:${initiativeId}`, INVITE_CODE_CHANGE_LIMITS))) {
          return { kind: 'limit' as const };
        }
        const inviteEnding = await changeInviteEnding(client, initiativeId, app.keyManager);
        const notice = await insertInviteCodeChangedNotice(client, initiativeId, app.keyManager);
        return { kind: 'changed' as const, inviteEnding, notice };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome.kind === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (outcome.kind === 'limit') {
        reply.code(429);
        return { error: 'invite_code_change_limit' };
      }
      await announce(initiativeId, outcome.notice);
      return { inviteEnding: outcome.inviteEnding };
    },
  );

  // Only the main organizer changes how people may join, under the group's row lock and not while it is
  // frozen, held or closing. Turning joining with the code alone on or off posts a notice to the feed.
  app.patch<{ Params: { id: string }; Body: JoiningBody }>(
    '/initiatives/:id/joining',
    { schema: joiningSchema, preHandler: [requireAuth(config), settingsRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const patch = request.body;
      if (patch.codeIsEnough !== undefined) {
        if (initiative.verificationMethod === 'in_person') {
          reply.code(400);
          return { error: 'code_is_enough_fixed' };
        }
      }

      const client = await app.db.connect();
      let notice: Awaited<ReturnType<typeof insertPost>> | null = null;
      let updated: Initiative;
      try {
        await client.query('begin');
        const { rows } = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for update',
          [initiativeId],
        );
        const g = rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        const result = await updateJoiningSettings(client, initiativeId, patch, app.keyManager);
        if (!result) {
          await client.query('rollback');
          reply.code(404);
          return { error: 'initiative_not_found' };
        }
        updated = result.after;
        if (!result.before.codeIsEnough && result.after.codeIsEnough) {
          notice = await insertCodeIsEnoughOnNotice(client, initiativeId, app.keyManager);
        } else if (result.before.codeIsEnough && !result.after.codeIsEnough) {
          notice = await insertCodeIsEnoughOffNotice(client, initiativeId, app.keyManager);
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      if (notice) await announce(initiativeId, notice);
      return {
        codeIsEnough: updated.codeIsEnough,
        codeJoinPaused: updated.codeJoinPaused,
        postingConfirmedOnly: updated.postingConfirmedOnly,
      };
    },
  );
}
