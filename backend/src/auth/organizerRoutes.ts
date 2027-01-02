// Organizer sign-in, refresh and sign-out, and the ways back in without the key: a recovery code, or a
// reset link sent to the organizer's own notification email. No recovery route issues a session.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import {
  findActiveCredentialIdForContactReset,
  clearSpentRecoveryCode,
  acknowledgeOrganizerRecoveryCode,
  organizerRecoveryCodeState,
  verifyOrganizerKey,
  findOrganizerKeys,
  findOrganizerRecoveryKeys,
  findOrganizerRedeemedBySpentSelector,
  liveCredentialScheme,
  organizerRecoverySelectorTaken,
  redeemOrganizerCodeKeepingKey,
  resetOrganizerWithNewKeys,
  setOrganizerRecoveryCodeWithKey,
} from './organizerCredentials.js';
import {
  hashSignIn,
  LOCKED_KEY_PATTERN,
  organizerKeysSchema,
  RECOVERY_SELECTOR_PATTERN,
  SIGN_IN_PATTERN,
  type OrganizerKeys,
  type RecoveryKeys,
} from './e2eeCredential.js';
import { verifyPasswordOrDummy } from './passwordVerify.js';
import {
  consumeRecoveryRequest,
  createRecoveryRequest,
  findLiveRecoveryRequest,
  findRecoveryRequest,
  forgetRecoveryRequestsForSubject,
  generateRecoveryRequestToken,
  parseRecoveryRequestToken,
  verifyRecoveryRequest,
} from './recoveryRequests.js';
import { enqueueRecoveryLink } from '../notifications/queue.js';
import { SPENT_CODE_BACKSTOP_MS } from './recoveryCode.js';
import {
  CredentialChangedDuringLoginError,
  issueProvedSession,
  revokeAllForSubject,
  revokeRefreshToken,
  revokeReplacedSession,
  rotateRefreshToken,
  unlockOf,
  withSubjectRevocationLock,
} from './session.js';
import { publishDisconnectSubject } from '../realtime/publish.js';
import { requireAuth } from './authenticate.js';
import { verifyRetiredOrganizerKey } from './organizerReturn.js';
import { clearOrganizerRefreshCookie, ORGANIZER_REFRESH_COOKIE, setOrganizerRefreshCookie } from './cookies.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { LOGIN_LIMITS, RECOVERY_LINK_SUBJECT_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { holdRowsOfCredential, keepSecondHalfOfCredential, ownSecondHalfOfCredential, readsNewerForms, SEALED_SECOND_PATTERN, sealedSecondSchema } from '../secondKeys/repository.js';

const loginSchema = {
  body: {
    type: 'object',
    required: ['initiativeId'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
      signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
    },
  },
} as const;

interface LoginBody {
  initiativeId: string;
  signIn?: string;
}

export async function registerOrganizerAuthRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const loginRateLimit = rateLimit(app.redis, [{ keyPrefix: 'organizer-login:ip', limits: LOGIN_LIMITS, identify: byIp }]);

  const recoverIpRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-recover:ip', limits: LOGIN_LIMITS, identify: byIp },
  ]);
  const recoverSelectorRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'organizer-recover:selector',
      limits: LOGIN_LIMITS,
      identify: (request) => {
        const body = request.body as { selector?: string } | undefined;
        return typeof body?.selector === 'string' && new RegExp(RECOVERY_SELECTOR_PATTERN).test(body.selector) ? body.selector : null;
      },
    },
  ]);
  const organizerWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-recovery-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Sign-in with the organizer key's sign-in value, never the key. Someone holding the exact key a
  // handover retired is told the seat moved. Any other wrong key costs the same and gets the same refusal.
  app.post<{ Body: LoginBody }>(
    '/auth/organizer/login',
    { schema: loginSchema, preHandler: loginRateLimit },
    async (request, reply) => {
      const { initiativeId, signIn } = request.body;
      if (signIn === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }

      const proved = await verifyOrganizerKey(app.db, initiativeId, signIn);
      if (!proved) {
        const retired = await verifyRetiredOrganizerKey(app.db, initiativeId, signIn);
        if (retired) {
          reply.code(409);
          return { error: 'organizer_replaced', memberLogin: retired.hasMemberLogin };
        }
        reply.code(401);
        return { error: 'invalid_credentials' };
      }
      const organizerCredentialId = proved.credentialId;
      if (!readsNewerForms(request) && (await ownSecondHalfOfCredential(app.db, organizerCredentialId, 'key'))) {
        reply.code(409);
        return { error: 'update_required' };
      }

      let session;
      try {
        session = await issueProvedSession(
          app.db,
          config,
          {
            initiativeId,
            role: 'organizer',
            subjectId: organizerCredentialId,
            provedGeneration: proved.authGeneration,
          },
          async (client) => {
            await clearSpentRecoveryCode(client, organizerCredentialId, proved.authGeneration);
          },
        );
      } catch (err) {
        if (err instanceof CredentialChangedDuringLoginError) {
          reply.code(401);
          return { error: 'invalid_credentials' };
        }
        throw err;
      }
      await revokeReplacedSession(app.db, request.cookies[ORGANIZER_REFRESH_COOKIE], { role: 'organizer', subjectId: organizerCredentialId });
      setOrganizerRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);

      const organizerKeys = await findOrganizerKeys(app.db, organizerCredentialId);
      const second = organizerKeys ? await ownSecondHalfOfCredential(app.db, organizerCredentialId, 'key') : null;
      return { accessToken: session.accessToken, ...unlockOf(session), ...(organizerKeys ? { organizerKeys: { ...organizerKeys, ...(second ? { second } : {}) } } : {}) };
    },
  );

  app.post('/auth/organizer/refresh', async (request, reply) => {
    const presented = request.cookies[ORGANIZER_REFRESH_COOKIE];
    if (!presented) {
      reply.code(401);
      return { error: 'missing_refresh_token' };
    }

    try {
      const rotated = await rotateRefreshToken(app.db, config, presented, 'organizer');
      if (rotated.role !== 'organizer') {
        clearOrganizerRefreshCookie(reply, config);
        reply.code(401);
        return { error: 'invalid_refresh_token' };
      }
      if (!readsNewerForms(request) && (await ownSecondHalfOfCredential(app.db, rotated.subjectId, 'key'))) {
        await revokeRefreshToken(app.db, rotated.refreshToken);
        clearOrganizerRefreshCookie(reply, config);
        reply.code(401);
        return { error: 'invalid_refresh_token' };
      }

      setOrganizerRefreshCookie(reply, config, rotated.refreshToken, rotated.refreshExpiresAt);
      return { accessToken: rotated.accessToken, ...unlockOf(rotated) };
    } catch (err) {
      app.log.warn({ err }, 'organizer refresh failed');
      clearOrganizerRefreshCookie(reply, config);
      reply.code(401);
      return { error: 'invalid_refresh_token' };
    }
  });

  // Sign-out ends the account's sessions and always clears the cookie, even when the revoke fails, which
  // it then reports.
  app.post('/auth/organizer/logout', async (request, reply) => {
    const presented = request.cookies[ORGANIZER_REFRESH_COOKIE];
    let revoked = true;
    if (presented) {
      try {
        await revokeRefreshToken(app.db, presented);
      } catch {
        revoked = false;
      }
    }
    clearOrganizerRefreshCookie(reply, config);
    reply.code(revoked ? 204 : 503);
    return revoked ? undefined : { error: 'revoke_failed' };
  });

  // Recovery code, first step: proves the code and returns the private key it locks, so the browser can
  // lock it again under a new organizer key. Nothing is spent.
  app.post<{ Body: { selector: string; signIn: string } }>(
    '/auth/organizer/recover/begin',
    {
      schema: {
        body: {
          type: 'object',
          required: ['selector', 'signIn'],
          additionalProperties: false,
          properties: {
            selector: { type: 'string', pattern: RECOVERY_SELECTOR_PATTERN },
            signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
          },
        },
      },
      preHandler: [recoverIpRateLimit, recoverSelectorRateLimit],
    },
    async (request, reply) => {
      const live = await findOrganizerRecoveryKeys(app.db, request.body.selector);
      const ok = await verifyPasswordOrDummy(live?.verifierHash ?? null, request.body.signIn);
      if (!live || !ok) {
        reply.code(401);
        return { error: 'invalid_code' };
      }
      const second = await ownSecondHalfOfCredential(app.db, live.credentialId, 'keyRecovery');
      return { initiativeId: live.initiativeId, publicKey: live.publicKey, privateKeyByRecovery: live.privateKeyByRecovery, ...(second ? { second } : {}) };
    },
  );

  // Second step: spends the code for the new key and code the browser made, ends every session of the
  // credential and drops its pending reset links. A repeat of a completed request is confirmed, never
  // redone.
  app.post<{
    Body: {
      selector?: string;
      signIn?: string;
      newKey?: { signIn: string; privateKeyByKey: string; secondByKey?: string };
      newRecovery?: RecoveryKeys;
    };
  }>(
    '/auth/organizer/recover',
    {
      schema: {
        body: {
          type: 'object',
          required: [],
          additionalProperties: false,
          properties: {
            selector: { type: 'string', pattern: RECOVERY_SELECTOR_PATTERN },
            signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
            newKey: {
              type: 'object',
              required: ['signIn', 'privateKeyByKey'],
              additionalProperties: false,
              properties: {
                signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
                privateKeyByKey: { type: 'string', pattern: LOCKED_KEY_PATTERN },
                secondByKey: sealedSecondSchema,
              },
            },
            newRecovery: organizerKeysSchema.properties.recovery,
          },
        },
      },
      preHandler: [recoverIpRateLimit, recoverSelectorRateLimit],
    },
    async (request, reply) => {
      const { selector, signIn, newKey, newRecovery } = request.body;
      if (!selector || !signIn || !newKey || !newRecovery) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const live = await findOrganizerRecoveryKeys(app.db, selector);
      const ok = await verifyPasswordOrDummy(live?.verifierHash ?? null, signIn);
      if (!live || !ok) {
        const done = await findOrganizerRedeemedBySpentSelector(app.db, selector, SPENT_CODE_BACKSTOP_MS);
        const spentOk = await verifyPasswordOrDummy(done?.spentVerifierHash ?? null, signIn);
        const sameOutcome = done !== null && done.recoverySelector === newRecovery.selector
          && (await verifyPasswordOrDummy(done.keyHash, newKey.signIn));
        if (done && spentOk && sameOutcome) return { initiativeId: done.initiativeId };
        reply.code(401);
        return { error: 'invalid_code' };
      }
      if (await organizerRecoverySelectorTaken(app.db, newRecovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const keyHash = await hashSignIn(newKey.signIn);
      const recoveryVerifierHash = await hashSignIn(newRecovery.signIn);
      const redeemed = await withSubjectRevocationLock(app.db, 'organizer', live.credentialId, async (client) => {
        await holdRowsOfCredential(client, live.credentialId);
        const wrote = await redeemOrganizerCodeKeepingKey(client, live.credentialId, {
          presentedSelector: selector,
          keyHash,
          privateKeyByKey: newKey.privateKeyByKey,
          recoverySelector: newRecovery.selector,
          recoveryVerifierHash,
          privateKeyByRecovery: newRecovery.privateKeyByRecovery,
        });
        if (!wrote) return null;
        await keepSecondHalfOfCredential(client, live.credentialId, live.initiativeId, null, { key: newKey.secondByKey, keyRecovery: newRecovery.secondByRecovery });
        await forgetRecoveryRequestsForSubject(client, { organizerCredentialId: live.credentialId });
        await revokeAllForSubject(client, 'organizer', live.credentialId);
        return wrote;
      });
      if (!redeemed) {
        reply.code(401);
        return { error: 'invalid_code' };
      }
      await publishDisconnectSubject(app.redis, live.credentialId).catch((err: unknown) => {
        app.log.warn({ err }, 'organizer recovery completed but disconnecting live sockets failed');
      });
      return { initiativeId: redeemed.initiativeId };
    },
  );

  // Gives the organizer's own session their private key, locked by the organizer key.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer/keys',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || auth.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const keys = await findOrganizerKeys(app.db, auth.subjectId!);
      if (!keys) {
        reply.code(404);
        return { error: 'no_keys' };
      }
      const second = await ownSecondHalfOfCredential(app.db, auth.subjectId!, 'key');
      return { ...keys, ...(second ? { second } : {}) };
    },
  );

  // A new recovery code from Settings needs the organizer key's sign-in value as well as the session.
  app.post<{ Params: { id: string }; Body: { signIn?: unknown; recovery?: unknown } | undefined }>(
    '/initiatives/:id/organizer-recovery-code',
    { preHandler: [requireAuth(config), organizerWriteRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || auth.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const scheme = await liveCredentialScheme(app.db, auth.subjectId!);
      const body = request.body;
      if (body && (body.signIn !== undefined || body.recovery !== undefined)) {
        const recovery = body.recovery as { selector?: unknown; signIn?: unknown; privateKeyByRecovery?: unknown; secondByRecovery?: unknown } | undefined;
        const valid = typeof body.signIn === 'string' && new RegExp(SIGN_IN_PATTERN).test(body.signIn)
          && typeof recovery?.selector === 'string' && new RegExp(RECOVERY_SELECTOR_PATTERN).test(recovery.selector)
          && typeof recovery.signIn === 'string' && new RegExp(SIGN_IN_PATTERN).test(recovery.signIn)
          && typeof recovery.privateKeyByRecovery === 'string' && new RegExp(LOCKED_KEY_PATTERN).test(recovery.privateKeyByRecovery)
          && (recovery.secondByRecovery === undefined || (typeof recovery.secondByRecovery === 'string' && new RegExp(SEALED_SECOND_PATTERN).test(recovery.secondByRecovery)));
        if (!valid) {
          reply.code(400);
          return { error: 'invalid_request' };
        }
        if (scheme !== 'derived') {
          reply.code(409);
          return { error: 'not_on_new_scheme' };
        }
        const proved = await verifyOrganizerKey(app.db, auth.initiativeId!, body.signIn as string);
        if (!proved || proved.credentialId !== auth.subjectId) {
          reply.code(403);
          return { error: 'organizer_key_incorrect' };
        }
        const code = recovery as unknown as RecoveryKeys;
        if (await organizerRecoverySelectorTaken(app.db, code.selector)) {
          reply.code(409);
          return { error: 'recovery_selector_taken' };
        }
        const verifierHash = await hashSignIn(code.signIn);
        const wrote = await withSubjectRevocationLock(app.db, 'organizer', auth.subjectId!, async (client) => {
          await holdRowsOfCredential(client, auth.subjectId!);
          const set = await setOrganizerRecoveryCodeWithKey(
            client,
            auth.subjectId!,
            { selector: code.selector, verifierHash, privateKeyByRecovery: code.privateKeyByRecovery },
            auth.gen,
          );
          if (set) await keepSecondHalfOfCredential(client, auth.subjectId!, auth.initiativeId!, null, { keyRecovery: code.secondByRecovery });
          return set;
        });
        if (!wrote) {
          reply.code(401);
          return { error: 'invalid_access_token' };
        }
        return { ok: true };
      }
      reply.code(409);
      return { error: 'update_required' };
    },
  );

  // Asks for a reset link to the organizer's own notification email. The answer is the same whether or not
  // the group or a contact exists, with a silent limit per credential. The notification sender reads the
  // address and sends the link.
  app.post<{ Body: { initiativeId: string } }>(
    '/auth/organizer/recover/contact',
    {
      schema: {
        body: {
          type: 'object',
          required: ['initiativeId'],
          additionalProperties: false,
          properties: { initiativeId: { type: 'string', minLength: 1, maxLength: 32 } },
        },
      },
      preHandler: [recoverIpRateLimit],
    },
    async (request, reply) => {
      reply.code(202);
      const initiativeId = request.body.initiativeId.trim().toLowerCase();
      const credentialId = await findActiveCredentialIdForContactReset(app.db, initiativeId);
      if (!credentialId) return { accepted: true };

      if (
        !(await consumeToken(
          app.redis,
          `ratelimit:recover-contact:credential:${credentialId}`,
          RECOVERY_LINK_SUBJECT_LIMITS,
        ))
      ) {
        return { accepted: true };
      }

      const live = await findLiveRecoveryRequest(app.db, { organizerCredentialId: credentialId });
      if (live) {
        await enqueueRecoveryLink(app.notificationQueue, live.selector);
        return { accepted: true };
      }

      const token = generateRecoveryRequestToken();
      await createRecoveryRequest(app.db, {
        initiativeId,
        subject: { organizerCredentialId: credentialId },
        token,
      });
      await enqueueRecoveryLink(app.notificationQueue, token.selector);
      return { accepted: true };
    },
  );

  // Redeems the emailed link once, for a new organizer key and key pair made in the browser, and ends
  // every session of the credential and of the organizer's member row.
  app.post<{ Body: { token: string; credential?: OrganizerKeys } }>(
    '/auth/organizer/recover/link',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          additionalProperties: false,
          properties: { token: { type: 'string', minLength: 8, maxLength: 128 }, credential: organizerKeysSchema },
        },
      },
      preHandler: [recoverIpRateLimit],
    },
    async (request, reply) => {
      const parsed = parseRecoveryRequestToken(request.body.token);
      const found = parsed ? await findRecoveryRequest(app.db, parsed.selector) : null;
      const ok = await verifyRecoveryRequest(found, parsed?.verifier ?? '');
      if (!parsed || !found || !ok || !found.organizerCredentialId) {
        reply.code(401);
        return { error: 'invalid_token' };
      }
      const evicting = found.organizerCredentialId;
      const provedGeneration = found.authGeneration;
      const { credential } = request.body;
      if (!credential) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (await organizerRecoverySelectorTaken(app.db, credential.recovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const keys = {
        keyHash: await hashSignIn(credential.signIn),
        publicKey: credential.publicKey,
        privateKeyByKey: credential.privateKeyByKey,
        recoverySelector: credential.recovery.selector,
        recoveryVerifierHash: await hashSignIn(credential.recovery.signIn),
        privateKeyByRecovery: credential.recovery.privateKeyByRecovery,
      };
      const reset = await withSubjectRevocationLock(app.db, 'organizer', evicting, async (client) => {
        if (!(await consumeRecoveryRequest(client, parsed.selector, provedGeneration))) return null;
        const done = await resetOrganizerWithNewKeys(client, evicting, keys, provedGeneration);
        if (!done) return null;
        await keepSecondHalfOfCredential(client, evicting, done.initiativeId, credential.second ?? null, { key: credential.secondByKey, keyRecovery: credential.recovery.secondByRecovery });
        await forgetRecoveryRequestsForSubject(client, { organizerCredentialId: evicting });
        await revokeAllForSubject(client, 'organizer', evicting);
        await revokeAllForSubject(client, 'participant', done.participantId);
        return done;
      });
      if (!reset) {
        reply.code(401);
        return { error: 'invalid_token' };
      }
      for (const subject of [evicting, reset.participantId]) {
        await publishDisconnectSubject(app.redis, subject).catch((err: unknown) => {
          app.log.warn({ err }, 'organizer recovery completed but disconnecting live sockets failed');
        });
      }
      return { initiativeId: reset.initiativeId };
    },
  );

  // Says only whether a recovery code exists and whether the organizer said they saved it, never the code.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-recovery-code',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || auth.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const state = await organizerRecoveryCodeState(app.db, auth.subjectId);
      return { hasRecoveryCode: state?.hasRecoveryCode ?? false, acknowledged: state?.acknowledged ?? false };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-recovery-code/acknowledge',
    { preHandler: [requireAuth(config), organizerWriteRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || auth.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      await acknowledgeOrganizerRecoveryCode(app.db, auth.subjectId);
      return { acknowledged: true };
    },
  );
}
