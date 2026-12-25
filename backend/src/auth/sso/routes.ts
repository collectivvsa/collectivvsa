// Google and Microsoft sign-in (OpenID Connect, with PKCE, a nonce and a single-use state). From the ID
// token only the account ID and the employer's Google domain or Microsoft tenant are used. The account ID
// becomes the identity fingerprint, and the email Google includes is dropped when the token is checked.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config, OAuthCredentials } from '../../config.js';
import { findInitiativeById } from '../../initiatives/repository.js';
import { INVITE_CODE_CHANGED, isCurrentCode, joinTicketValid } from '../../initiatives/inviteEnding.js';
import { consumeInitiativeDraft, peekInitiativeDraft } from '../../initiatives/draft.js';
import { createInitiativeWithOrganizer, organizerCredentialRefusal } from '../../initiatives/createWithOrganizer.js';
import { organizerKeysSchema, type OrganizerKeys } from '../e2eeCredential.js';
import { findParticipantByDigest } from '../../participants/repository.js';
import { applyWorkProof, findAwaitingWorkProof } from '../organizerReturn.js';
import { enqueueOrganizerReturn } from '../../notifications/queue.js';
import { computeIdentityDigest } from '../../secrets/identityDigest.js';
import { issueSignupToken } from '../signupToken.js';
import { byIp, rateLimit } from '../../lib/rateLimitHook.js';
import { MASS_INVITE_INITIATIVE_LIMITS, SSO_START_LIMITS } from '../../lib/rateLimits.js';
import { generatePkcePair } from './pkce.js';
import { getProviderEndpoints, type SsoProvider } from './providerEndpoints.js';
import { createSsoState, consumeSsoState } from './state.js';
import { lookupEntraTenant } from './entraDiscovery.js';
import { SsoCodeRefusedError, exchangeCodeForIdToken } from './tokenExchange.js';
import { verifySsoIdToken } from './verifyIdToken.js';
import { ssoClaimLogFields } from './claimLog.js';
import { countHourly } from '../../lib/requestLogKind.js';
import { isAcceptedEpoch } from '../../vouch/epoch.js';
import { decodeBlinded, membershipAlreadyVerified, membershipVerifyOpen, verifyMembershipAndSign } from '../../vouch/membership.js';

const CONSUMER_TENANT_GUID = '9188040d-6c67-4c5b-b112-36a304b66dad';

const RETURN_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const startQuerySchema = {
  querystring: {
    type: 'object',
    required: ['provider'],
    additionalProperties: false,
    properties: {
      provider: { type: 'string', enum: ['google', 'microsoft'] },
      initiativeId: { type: 'string' },
      draftToken: { type: 'string' },
      returnRef: { type: 'string', maxLength: 64 },
      intent: { type: 'string', enum: ['membership'] },
      epoch: { type: 'integer' },
      blindedMessage: { type: 'string', maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' },
      joinTicket: { type: 'string', maxLength: 128 },
    },
  },
} as const;

interface StartQuery {
  provider: SsoProvider;
  initiativeId?: string;
  draftToken?: string;
  returnRef?: string;
  intent?: 'membership';
  epoch?: number;
  blindedMessage?: string;
  joinTicket?: string;
}

const callbackQuerySchema = {
  querystring: {
    type: 'object',
    required: ['code', 'state'],
    additionalProperties: false,
    properties: {
      code: { type: 'string' },
      state: { type: 'string' },
    },
  },
} as const;

interface CallbackQuery {
  code: string;
  state: string;
}

const callbackBodySchema = {
  body: {
    type: 'object',
    required: ['code', 'state'],
    additionalProperties: false,
    properties: {
      code: { type: 'string' },
      state: { type: 'string' },
      organizerCredential: organizerKeysSchema,
    },
  },
} as const;

interface CallbackBody extends CallbackQuery {
  organizerCredential?: OrganizerKeys;
}

function credentialsFor(config: Config, provider: SsoProvider): OAuthCredentials | null {
  return provider === 'google' ? config.googleOAuth : config.microsoftOAuth;
}

function ssoRedirectUri(config: Config): string {
  return `${config.frontendOrigin}/auth/sso/callback`;
}

// Logs why a domain or tenant check failed: claim names and the employer's domain or tenant, never the
// account ID.
function logSsoRefusal(
  request: FastifyRequest,
  phase: 'create' | 'join' | 'return' | 'membership',
  provider: SsoProvider,
  claims: { hd?: string; tid?: string; claimNames: string[] },
  expected: { domain?: string | null; tenantId?: string | null },
  reason: string,
): void {
  request.log.warn({ phase, reason, ...ssoClaimLogFields(provider, claims, expected) }, 'sso sign-in refused');
}

export async function registerSsoRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const ssoStartRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'sso-start:ip', limits: SSO_START_LIMITS, identify: byIp },
    {
      keyPrefix: 'sso-start:initiative',
      limits: MASS_INVITE_INITIATIVE_LIMITS,
      identify: (request: FastifyRequest) => {
        const query = request.query as StartQuery;
        return query.initiativeId ?? query.draftToken ?? query.returnRef ?? null;
      },
    },
  ]);

  // Says which providers this server can use, and nothing else.
  app.get('/auth/sso/availability', async () => ({
    google: credentialsFor(config, 'google') !== null,
    microsoft: credentialsFor(config, 'microsoft') !== null,
  }));

  // Asks Microsoft, from the server, whether a domain is a Microsoft tenant. The answer is advisory only.
  const discoveryRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'sso-discovery:ip', limits: SSO_START_LIMITS, identify: byIp },
  ]);

  app.get<{ Querystring: { domain?: string } }>(
    '/auth/sso/workplace-providers',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['domain'],
          properties: { domain: { type: 'string', maxLength: 253 } },
        },
      },
      preHandler: discoveryRateLimit,
    },
    async (request) => ({
      microsoft: await lookupEntraTenant(app.redis, request.query.domain ?? ''),
      google: null,
    }),
  );

  // Starts a sign-in: checks the group or draft and the provider, and stores the flow's state in Redis.
  // Nothing is compared with members here.
  app.get<{ Querystring: StartQuery }>(
    '/auth/sso/start',
    { schema: startQuerySchema, preHandler: ssoStartRateLimit },
    async (request, reply) => {
      const { provider, initiativeId, draftToken, returnRef, intent, epoch, blindedMessage, joinTicket } = request.query;
      if (returnRef || intent === 'membership') countHourly(request);

      const oauthCredentials = credentialsFor(config, provider);
      if (!oauthCredentials) {
        reply.code(503);
        return { error: 'sso_not_configured' };
      }

      if ([initiativeId, draftToken, returnRef].filter(Boolean).length !== 1 || (intent === 'membership' && !initiativeId)) {
        reply.code(400);
        return { error: 'exactly_one_of_initiativeId_or_draftToken_required' };
      }

      const { verifier, challenge } = generatePkcePair();
      const nonce = randomBytes(16).toString('base64url');
      let domainHint: string | undefined;
      let state: string;

      if (returnRef) {
        // A reference that is not a request ID is refused before the database sees it, as the email route
        // refuses it.
        const pending = RETURN_REF.test(returnRef) ? await findAwaitingWorkProof(app.db, returnRef) : null;
        if (!pending) {
          reply.code(400);
          return { error: 'invalid_or_expired_return' };
        }
        const initiative = await findInitiativeById(app.db, pending.initiativeId, app.keyManager);
        if (!initiative) {
          reply.code(404);
          return { error: 'initiative_not_found' };
        }
        const expectedMethod = provider === 'google' ? 'sso_google' : 'sso_microsoft';
        if (initiative.verificationMethod !== expectedMethod) {
          reply.code(400);
          return { error: 'wrong_verification_method' };
        }
        domainHint = initiative.domain;
        state = await createSsoState(app.redis, {
          purpose: 'organizer_return',
          returnId: pending.id,
          initiativeId: initiative.id,
          provider,
          verifier,
          nonce,
          redirectUri: ssoRedirectUri(config),
        });
      } else if (draftToken) {
        const draft = await peekInitiativeDraft(app.redis, draftToken);
        if (!draft) {
          reply.code(400);
          return { error: 'invalid_or_expired_draft' };
        }
        const expectedMethod = provider === 'google' ? 'sso_google' : 'sso_microsoft';
        if (draft.verificationMethod !== expectedMethod) {
          reply.code(400);
          return { error: 'wrong_verification_method' };
        }
        domainHint = provider === 'google' ? draft.domain : undefined;
        state = await createSsoState(app.redis, {
          purpose: 'organizer_create',
          draftToken,
          provider,
          verifier,
          nonce,
          redirectUri: ssoRedirectUri(config),
        });
      } else if (intent === 'membership') {
        const initiative = await findInitiativeById(app.db, initiativeId!, app.keyManager);
        if (!initiative) {
          reply.code(404);
          return { error: 'initiative_not_found' };
        }
        const expectedMethod = provider === 'google' ? 'sso_google' : 'sso_microsoft';
        if (initiative.verificationMethod !== expectedMethod) {
          reply.code(400);
          return { error: 'wrong_verification_method' };
        }
        if (epoch === undefined || !isAcceptedEpoch(epoch) || !decodeBlinded(blindedMessage)) {
          reply.code(400);
          return { error: 'invalid_blinded_message' };
        }
        domainHint = initiative.domain;
        state = await createSsoState(app.redis, {
          purpose: 'membership_verify',
          initiativeId: initiative.id,
          provider,
          verifier,
          nonce,
          epoch,
          blindedMessage: blindedMessage!,
          redirectUri: ssoRedirectUri(config),
        });
      } else {
        const initiative = await findInitiativeById(app.db, initiativeId!, app.keyManager);
        if (!initiative) {
          reply.code(404);
          return { error: 'initiative_not_found' };
        }
        // Joining needs the group's current invite code. This is a page the browser opened, so a refusal goes
        // back to the join page, which says so.
        if (!joinTicketValid(config.jwtSigningSecret, initiative, joinTicket)) {
          return reply.redirect(`${config.frontendOrigin}/join/${initiative.id}`);
        }
        const expectedMethod = provider === 'google' ? 'sso_google' : 'sso_microsoft';
        if (initiative.verificationMethod !== expectedMethod) {
          reply.code(400);
          return { error: 'wrong_verification_method' };
        }
        domainHint = initiative.domain;
        state = await createSsoState(app.redis, {
          purpose: 'participant_verify',
          initiativeId: initiative.id,
          inviteEnding: initiative.inviteEnding,
          provider,
          verifier,
          nonce,
          redirectUri: ssoRedirectUri(config),
        });
      }

      const endpoints = getProviderEndpoints(provider, config.isProduction);
      const authorizeUrl = new URL(endpoints.authorizationEndpoint);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', oauthCredentials.clientId);
      authorizeUrl.searchParams.set('redirect_uri', ssoRedirectUri(config));
      // Google is asked for openid and email, because it sends the domain claim only with email. Microsoft
      // is asked for openid alone. Neither is asked for profile.
      authorizeUrl.searchParams.set('scope', provider === 'google' ? 'openid email' : 'openid');
      // Each sign-in sends prompt=select_account and max_age=0 to Google and prompt=login to Microsoft,
      // asking the provider not to reuse a signed-in account silently.
      if (provider === 'google') {
        authorizeUrl.searchParams.set('prompt', 'select_account');
        authorizeUrl.searchParams.set('max_age', '0');
      } else {
        authorizeUrl.searchParams.set('prompt', 'login');
      }
      authorizeUrl.searchParams.set('state', state);
      authorizeUrl.searchParams.set('nonce', nonce);
      authorizeUrl.searchParams.set('code_challenge', challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      if (provider === 'google' && domainHint) {
        authorizeUrl.searchParams.set('hd', domainHint);
      }

      reply.redirect(authorizeUrl.toString());
    },
  );

  // The callback trades the code for an ID token and checks its signature, audience, issuer and nonce. It
  // logs only the claim names and the employer's domain or tenant, and for a refused code the provider's
  // name and status.
  const callbackHandler = async (
    request: FastifyRequest,
    reply: FastifyReply,
    { code, state, organizerCredential }: { code: string; state: string; organizerCredential?: OrganizerKeys },
  ) => {
      const credentialRefused = await organizerCredentialRefusal(app, organizerCredential);
      if (credentialRefused) {
        reply.code(credentialRefused.status);
        return { error: credentialRefused.error };
      }

      const stateEntry = await consumeSsoState(app.redis, state);
      if (!stateEntry) {
        reply.code(400);
        return { error: 'invalid_or_expired_state' };
      }

      const provider: SsoProvider = stateEntry.provider;
      const oauthCredentials = credentialsFor(config, provider);
      if (!oauthCredentials) {
        reply.code(503);
        return { error: 'sso_not_configured' };
      }

      const endpoints = getProviderEndpoints(provider, config.isProduction);
      let idToken: string;
      try {
        idToken = await exchangeCodeForIdToken({
          tokenEndpoint: endpoints.tokenEndpoint,
          code,
          clientId: oauthCredentials.clientId,
          clientSecret: oauthCredentials.clientSecret,
          redirectUri: stateEntry.redirectUri ?? ssoRedirectUri(config),
          codeVerifier: stateEntry.verifier,
        });
      } catch (err) {
        // A code the provider refuses (made up, already used, or expired) is a failed sign-in, answered as
        // one. The state is already spent, so the person starts again.
        if (!(err instanceof SsoCodeRefusedError)) throw err;
        request.log.info({ provider, providerStatus: err.providerStatus }, 'sso code refused by provider');
        reply.code(400);
        if (stateEntry.purpose === 'organizer_return') return { error: 'sso_code_refused', flow: 'organizer_return' };
        if (stateEntry.purpose === 'membership_verify') {
          return { error: 'sso_code_refused', flow: 'membership', initiativeId: stateEntry.initiativeId };
        }
        return { error: 'sso_code_refused' };
      }

      const claims = await verifySsoIdToken({
        idToken,
        jwksUri: endpoints.jwksUri,
        audience: oauthCredentials.clientId,
        issuer: endpoints.issuer,
      });
      request.log.info(ssoClaimLogFields(provider, claims), 'sso claims received');

      if (claims.nonce !== stateEntry.nonce) {
        reply.code(400);
        return { error: 'invalid_nonce' };
      }

      // Creating a group: the Google domain must match the draft's, or the Microsoft tenant must be a work
      // tenant, which becomes the group's. The account ID becomes the organizer's identity fingerprint.
      if (stateEntry.purpose === 'organizer_create') {
        const draft = await peekInitiativeDraft(app.redis, stateEntry.draftToken);
        if (!draft) {
          reply.code(400);
          return { error: 'invalid_or_expired_draft' };
        }

        if (provider === 'google') {
          if (!claims.hd || claims.hd.toLowerCase() !== draft.domain) {
            logSsoRefusal(request, 'create', provider, claims, { domain: draft.domain }, 'domain_mismatch');
            reply.code(400);
            return { error: 'domain_mismatch' };
          }
          if (!organizerCredential) {
            reply.code(409);
            return { error: 'update_required' };
          }
          if (!(await consumeInitiativeDraft(app.redis, stateEntry.draftToken))) {
            reply.code(400);
            return { error: 'invalid_or_expired_draft' };
          }
          const result = await createInitiativeWithOrganizer(
            app,
            config,
            reply,
            {
              title: draft.title,
              domain: draft.domain,
              verificationMethod: 'sso_google',
              hasExistingUnion: draft.hasExistingUnion,
              codeIsEnough: draft.codeIsEnough === true,
            },
            {
              policyVersion: draft.policyVersion ?? null,
              policyTextSha256: draft.policyTextSha256 ?? null,
              policyTextLanguage: draft.policyTextLanguage ?? null,
            },
            { value: claims.sub },
            organizerCredential,
          );
          reply.code(201);
          return result;
        }

        if (!claims.tid || claims.tid === CONSUMER_TENANT_GUID) {
          logSsoRefusal(request, 'create', provider, claims, {}, 'invalid_tenant');
          reply.code(400);
          return { error: 'invalid_tenant' };
        }
        if (!organizerCredential) {
          reply.code(409);
          return { error: 'update_required' };
        }
        if (!(await consumeInitiativeDraft(app.redis, stateEntry.draftToken))) {
          reply.code(400);
          return { error: 'invalid_or_expired_draft' };
        }
        const result = await createInitiativeWithOrganizer(
          app,
          config,
          reply,
          {
            title: draft.title,
            domain: draft.domain,
            verificationMethod: 'sso_microsoft',
            entraTenantId: claims.tid,
            hasExistingUnion: draft.hasExistingUnion,
            codeIsEnough: draft.codeIsEnough === true,
          },
          {
              policyVersion: draft.policyVersion ?? null,
              policyTextSha256: draft.policyTextSha256 ?? null,
              policyTextLanguage: draft.policyTextLanguage ?? null,
            },
          { value: claims.sub },
          organizerCredential,
        );
        reply.code(201);
        return result;
      }

      // A former organizer's work proof: the employer is checked first, then the account's fingerprint is
      // compared with theirs.
      if (stateEntry.purpose === 'organizer_return') {
        const initiative = await findInitiativeById(app.db, stateEntry.initiativeId, app.keyManager);
        if (!initiative) {
          reply.code(404);
          return { error: 'initiative_not_found', flow: 'organizer_return' };
        }
        if (stateEntry.provider === 'google') {
          if (!claims.hd || claims.hd.toLowerCase() !== initiative.domain) {
            logSsoRefusal(request, 'return', stateEntry.provider, claims, { domain: initiative.domain }, 'domain_mismatch');
            reply.code(400);
            return { error: 'domain_mismatch', flow: 'organizer_return' };
          }
        } else if (!claims.tid || claims.tid === CONSUMER_TENANT_GUID || claims.tid !== initiative.entraTenantId) {
          logSsoRefusal(
            request, 'return', stateEntry.provider, claims, { tenantId: initiative.entraTenantId }, 'tenant_mismatch',
          );
          reply.code(400);
          return { error: 'tenant_mismatch', flow: 'organizer_return' };
        }
        const returnKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiative.id);
        const proved = await applyWorkProof(
          app.db,
          app.keyManager,
          stateEntry.returnId,
          computeIdentityDigest(returnKey, claims.sub),
        );
        if (proved.outcome === 'gone') {
          reply.code(400);
          return { error: 'invalid_or_expired_return', flow: 'organizer_return' };
        }
        if (proved.outcome === 'frozen') {
          reply.code(403);
          return { error: 'initiative_frozen', flow: 'organizer_return' };
        }
        if (proved.outcome === 'mismatch') {
          reply.code(409);
          return { error: 'identity_mismatch', attemptsLeft: proved.attemptsLeft, flow: 'organizer_return' };
        }
        await enqueueOrganizerReturn(app.notificationQueue, stateEntry.returnId).catch((err: unknown) =>
          request.log.warn({ err }, 'organizer return notice could not be queued'),
        );
        return {
          outcome: 'organizer_return',
          initiativeId: proved.initiativeId,
          eligibleAt: proved.eligibleAt.toISOString(),
          username: proved.username,
        };
      }

      // Confirming a code-only membership: the employer is checked, then the member's blinded request is
      // signed.
      if (stateEntry.purpose === 'membership_verify') {
        const refuse = (status: number, error: string) => {
          reply.code(status);
          return { error, flow: 'membership', initiativeId: stateEntry.initiativeId };
        };
        const initiative = await findInitiativeById(app.db, stateEntry.initiativeId, app.keyManager);
        if (!initiative) return refuse(404, 'initiative_not_found');
        if (!membershipVerifyOpen(initiative)) return refuse(403, 'membership_verify_unavailable');
        if (stateEntry.provider === 'google') {
          if (!claims.hd || claims.hd.toLowerCase() !== initiative.domain) {
            logSsoRefusal(request, 'membership', stateEntry.provider, claims, { domain: initiative.domain }, 'domain_mismatch');
            return refuse(400, 'domain_mismatch');
          }
        } else if (!claims.tid || claims.tid === CONSUMER_TENANT_GUID || claims.tid !== initiative.entraTenantId) {
          logSsoRefusal(request, 'membership', stateEntry.provider, claims, { tenantId: initiative.entraTenantId }, 'tenant_mismatch');
          return refuse(400, 'tenant_mismatch');
        }
        const blinded = decodeBlinded(stateEntry.blindedMessage);
        if (!blinded) return refuse(400, 'invalid_blinded_message');
        const membershipKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiative.id);
        const signed = await verifyMembershipAndSign(
          app.db,
          app.keyManager,
          initiative,
          computeIdentityDigest(membershipKey, claims.sub),
          stateEntry.epoch,
          blinded,
        );
        if (signed.outcome === 'used') return refuse(409, 'identity_already_used');
        if (signed.outcome === 'frozen') return refuse(403, 'initiative_frozen');
        if (signed.outcome === 'invalid') return refuse(400, 'invalid_blinded_message');
        return { outcome: 'membership_verified', initiativeId: initiative.id, epoch: signed.epoch, signature: signed.signature };
      }

      // Joining: the employer's domain or tenant must match the group's. Only then is the fingerprint
      // compared with the group's members, and a new account gets a signup token.
      const { initiativeId, provider: stateProvider, inviteEnding = null } = stateEntry;
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      if (stateProvider === 'google') {
        if (!claims.hd || claims.hd.toLowerCase() !== initiative.domain) {
          logSsoRefusal(request, 'join', stateProvider, claims, { domain: initiative.domain }, 'domain_mismatch');
          reply.code(400);
          return { error: 'domain_mismatch' };
        }
      } else {
        if (!claims.tid || claims.tid === CONSUMER_TENANT_GUID || claims.tid !== initiative.entraTenantId) {
          logSsoRefusal(
            request, 'join', stateProvider, claims, { tenantId: initiative.entraTenantId }, 'tenant_mismatch',
          );
          reply.code(400);
          return { error: 'tenant_mismatch' };
        }
      }

      const initiativeKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiativeId);
      const digest = computeIdentityDigest(initiativeKey, claims.sub);

      const existing = await findParticipantByDigest(app.db, initiativeId, digest);
      if (existing) {
        return { outcome: existing.isOrganizer ? 'organizer' : 'existing', initiativeId };
      }
      if (await membershipAlreadyVerified(app.db, initiativeId, digest)) {
        reply.code(409);
        return { error: 'identity_already_used' };
      }

      if (!isCurrentCode(initiative, inviteEnding)) {
        reply.code(409);
        return { error: INVITE_CODE_CHANGED, initiativeId };
      }

      const signupToken = await issueSignupToken(app.redis, {
        initiativeId,
        digest,
        method: stateProvider === 'google' ? 'sso_google' : 'sso_microsoft',
        inviteEnding,
      });
      return { outcome: 'new', signupToken, initiativeId, ...(inviteEnding === null ? {} : { inviteEnding }) };
  };

  app.get<{ Querystring: CallbackQuery }>('/auth/sso/callback', { schema: callbackQuerySchema }, (request, reply) =>
    callbackHandler(request, reply, request.query),
  );
  app.post<{ Body: CallbackBody }>('/auth/sso/callback', { schema: callbackBodySchema }, (request, reply) =>
    callbackHandler(request, reply, request.body),
  );
}
