// Routes for the direct handover. The organizer and the accepted co-organizers see a live offer, only the
// named co-organizer can accept or decline it, and other members are refused.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from './authenticate.js';
import { isLead, isMainOrganizer } from './lead.js';
import { organizerCredentialStillLive, organizerRecoverySelectorTaken, verifyOrganizerKey } from './organizerCredentials.js';
import {
  hashSignIn,
  LOCKED_KEY_PATTERN,
  organizerKeysSchema,
  passwordSaltFor,
  SALT_PATTERN,
  SIGN_IN_PATTERN,
  type OrganizerKeys,
} from './e2eeCredential.js';
import { acceptedCoOrganizerId, displayNameForParticipant, sealedNameForParticipant } from './organizerKeyReissue.js';
import {
  acceptHandoverOffer,
  createHandoverOffer,
  declineHandoverOffer,
  findLiveHandoverOffer,
  HANDOVER_OFFER_DAYS,
  handoverCandidates,
  settleDeadHandoverOffers,
  withdrawHandoverOffer,
} from './organizerHandover.js';
import { revokeSubjectAccessTokens } from './tokenRevocation.js';
import { publishDisconnectSubject } from '../realtime/publish.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { decryptUsername, storedNameHash } from '../participants/username.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';

import { sealPasswordHash } from './passwordAtRest.js';
import { sealedSecondSchema } from '../secondKeys/repository.js';
const offerSchema = {
  body: {
    type: 'object',
    required: ['toHandle'],
    additionalProperties: false,
    properties: {
      toHandle: { type: 'string', minLength: 1, maxLength: 32 },
      stayCoOrganizer: { type: 'boolean' },
      outgoing: {
        type: 'object',
        required: ['signIn', 'salt', 'privateKeyByPassword', 'keySignIn'],
        additionalProperties: false,
        properties: {
          signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
          salt: { type: 'string', pattern: SALT_PATTERN },
          privateKeyByPassword: { type: 'string', pattern: LOCKED_KEY_PATTERN },
          secondByPassword: sealedSecondSchema,
          keySignIn: { type: 'string', pattern: SIGN_IN_PATTERN },
        },
      },
    },
  },
} as const;

export async function registerOrganizerHandoverRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-handover-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Shows the live offer to the organizers by display name. The organizer also sees whom they could offer
  // the seat to.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-handover',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const auth = request.auth;
      const organizer = isMainOrganizer(auth, initiativeId) && (await isLead(app.db, auth, initiativeId));
      const coOrganizerId = organizer ? null : await acceptedCoOrganizerId(app.db, auth, initiativeId);
      if (!organizer && !coOrganizerId) {
        reply.code(403);
        return { error: 'leads_only' };
      }
      await settleDeadHandoverOffers(app.db, initiativeId);
      const live = await findLiveHandoverOffer(app.db, initiativeId);
      const offer = live
        ? {
            from: await displayNameForParticipant(app.db, live.fromParticipantId, app.keyManager),
            to: await displayNameForParticipant(app.db, live.toParticipantId, app.keyManager),
            fromName: await sealedNameForParticipant(app.db, live.fromParticipantId, app.keyManager),
            toName: await sealedNameForParticipant(app.db, live.toParticipantId, app.keyManager),
            stayCoOrganizer: live.stayCoOrganizer,
            expiresAt: live.expiresAt.toISOString(),
            createdAt: live.createdAt.toISOString(),
            mine: coOrganizerId !== null && coOrganizerId === live.toParticipantId,
          }
        : null;

      if (!organizer) return { offerDays: HANDOVER_OFFER_DAYS, offer };

      const { rows: me } = await app.db.query<{ has_name: boolean; username_enc: Buffer | null; username_hash_enc: Buffer | null }>(
        `select p.username_hash_digest is not null as has_name, p.username_enc, p.username_hash_enc
           from organizer_credentials oc join participants p on p.id = oc.participant_id
          where oc.id = $1 and oc.revoked_at is null`,
        [auth!.subjectId],
      );
      const { rows: dek } = await app.db.query<{ content_dek_ref: string }>(
        'select content_dek_ref from initiatives where id = $1',
        [initiativeId],
      );
      const dekRef = dek[0]?.content_dek_ref;
      const myHash =
        dekRef && me[0]
          ? await storedNameHash(app.keyManager, dekRef, initiativeId, { usernameHashEnc: me[0].username_hash_enc, usernameEnc: me[0].username_enc })
          : null;
      const candidates = [];
      for (const c of await handoverCandidates(app.db, initiativeId)) {
        const name = dekRef ? await decryptUsername(app.keyManager, dekRef, c.usernameEnc) : null;
        candidates.push({ handle: c.handle, username: name, name: await sealedNameForParticipant(app.db, c.participantId, app.keyManager) });
      }
      return {
        offerDays: HANDOVER_OFFER_DAYS,
        offer,
        candidates,
        hasDisplayName: me[0]?.has_name ?? false,
        ...(myHash ? { outgoingSalt: passwordSaltFor(config, initiativeId, myHash) } : {}),
      };
    },
  );

  // Making an offer needs the organizer key's sign-in value matched to this session's credential, and is
  // checked again under the group's lock.
  app.post<{
    Params: { id: string };
    Body: {
      toHandle: string;
      stayCoOrganizer?: boolean;
      outgoing?: { signIn: string; salt: string; privateKeyByPassword: string; secondByPassword?: string; keySignIn: string };
    };
  }>(
    '/initiatives/:id/organizer-handover',
    { schema: offerSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      const { outgoing } = request.body;
      if (outgoing === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const proved = await verifyOrganizerKey(app.db, initiativeId, outgoing.keySignIn);
      if (!proved || proved.credentialId !== request.auth!.subjectId) {
        reply.code(403);
        return { error: 'organizer_key_incorrect' };
      }
      const { rows: seat } = await app.db.query<{ username_enc: Buffer | null; username_hash_enc: Buffer | null; content_dek_ref: string }>(
        `select p.username_enc, p.username_hash_enc, i.content_dek_ref
           from organizer_credentials oc
           join participants p on p.id = oc.participant_id
           join initiatives i on i.id = oc.initiative_id
          where oc.id = $1 and oc.revoked_at is null`,
        [request.auth!.subjectId],
      );
      const nameHash = seat[0]
        ? await storedNameHash(app.keyManager, seat[0].content_dek_ref, initiativeId, { usernameHashEnc: seat[0].username_hash_enc, usernameEnc: seat[0].username_enc })
        : null;
      if (!nameHash) {
        reply.code(409);
        return { error: 'display_name_required' };
      }
      if (outgoing.salt !== passwordSaltFor(config, initiativeId, nameHash)) {
        reply.code(409);
        return { error: 'stale_salt' };
      }
      const { rows: [group] } = await app.db.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId]);
      if (!group) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const outgoingPasswordHash = await sealPasswordHash(app.keyManager, group.content_dek_ref, await hashSignIn(outgoing.signIn));
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await organizerCredentialStillLive(client, request.auth, initiativeId))) {
          return { ok: false, reason: 'session_superseded' } as const;
        }
        return createHandoverOffer(client, {
          initiativeId,
          fromCredentialId: request.auth!.subjectId!,
          toHandle: request.body.toHandle,
          stayCoOrganizer: request.body.stayCoOrganizer === true,
          outgoingPasswordHash,
          outgoingKey: { salt: outgoing.salt, privateKeyByPassword: outgoing.privateKeyByPassword, secondByPassword: outgoing.secondByPassword },
        });
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome.ok) {
        reply.code(outcome.reason === 'session_superseded' ? 403 : 409);
        return { error: outcome.reason };
      }
      reply.code(201);
      return { expiresAt: outcome.offer.expiresAt.toISOString() };
    },
  );

  // Withdrawing is refused under a legal hold or freeze, which keep the offer as it stands.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-handover/withdraw',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId) || !(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      const withdrawn = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        withdrawHandoverOffer(client, initiativeId),
      );
      if (withdrawn === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!withdrawn) {
        reply.code(409);
        return { error: 'nothing_offered' };
      }
      return { withdrawn: true };
    },
  );

  // Only the co-organizer the offer names can decline it.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-handover/decline',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      const declined = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        declineHandoverOffer(client, initiativeId, me),
      );
      if (declined === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!declined) {
        reply.code(409);
        return { error: 'nothing_offered' };
      }
      return { declined: true };
    },
  );

  // Acceptance takes the new organizer credential as the successor's browser made it, and issues no
  // session.
  app.post<{ Params: { id: string }; Body: { organizerCredential?: OrganizerKeys } | undefined }>(
    '/initiatives/:id/organizer-handover/accept',
    { schema: {
      body: {
        type: ['object', 'null'],
        additionalProperties: false,
        properties: { organizerCredential: organizerKeysSchema },
      },
    }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      const organizerCredential = request.body?.organizerCredential;
      if (!organizerCredential) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (await organizerRecoverySelectorTaken(app.db, organizerCredential.recovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const outcome = await acceptHandoverOffer(app.db, initiativeId, me, request.auth!.gen!, organizerCredential, app.keyManager);
      if (!outcome.ok) {
        reply.code(409);
        return { error: outcome.reason };
      }
      try {
        await revokeSubjectAccessTokens(app.redis, outcome.result.retiredCredentialId);
      } catch (err) {
        app.log.error(
          { err },
          'a direct organizer handover committed but the access-token denylist write failed; tokens of the retired credential are still refused by the database check',
        );
      }
      await publishDisconnectSubject(app.redis, outcome.result.formerOrganizerParticipantId).catch((err: unknown) => {
        app.log.warn({ err }, 'a direct organizer handover committed but disconnecting live sockets failed');
      });
      return { organizerKey: outcome.result.organizerKey, recoveryCode: outcome.result.recoveryCode };
    },
  );
}
