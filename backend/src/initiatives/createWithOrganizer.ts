// Creates a group after its organizer has proved they belong to the workplace. The group, the organizer's
// member seat, their sign-in credential and their first session are saved in one transaction.
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { insertOrganizerCredential, organizerRecoverySelectorTaken } from '../auth/organizerCredentials.js';
import { hashSignIn, type OrganizerKeys } from '../auth/e2eeCredential.js';
import { insertOrganizerParticipant } from '../participants/repository.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import { issueSession, revokeReplacedSession, unlockOf } from '../auth/session.js';
import { ORGANIZER_REFRESH_COOKIE, setOrganizerRefreshCookie } from '../auth/cookies.js';
import { insertInitiative, type CreateInitiativeParams } from './repository.js';
import { claimDeks } from '../secrets/unclaimedDeks.js';
import { insertCodeIsEnoughOnNotice } from '../vouch/joiningNotices.js';
import { keepSecondHalf } from '../secondKeys/repository.js';

export interface CreatedInitiativeResult {
  initiativeId: string;
  organizerKey: string | null;
  recoveryCode: string | null;
  accessToken: string;
  unlockSecret?: string;
}

// Checks the credential the organizer's browser made before the proof of workplace membership is used up,
// so a refusal leaves that proof usable for another try.
export async function organizerCredentialRefusal(
  app: FastifyInstance,
  credential: OrganizerKeys | undefined,
  { required = false }: { required?: boolean } = {},
): Promise<{ status: number; error: string } | null> {
  if (credential === undefined) return required ? { status: 409, error: 'update_required' } : null;
  if (await organizerRecoverySelectorTaken(app.db, credential.recovery.selector)) {
    return { status: 409, error: 'recovery_selector_taken' };
  }
  return null;
}

// The organizer key and its recovery code are made in the organizer's browser and are not sent here. The
// server stores argon2id hashes of the sign-in values derived from them, and the organizer's private key
// in the two locked forms the browser sent. Their policy acceptance is encrypted with the content key.
export async function createInitiativeWithOrganizer(
  app: FastifyInstance,
  config: Config,
  reply: FastifyReply,
  params: Omit<CreateInitiativeParams, 'contentDekRef' | 'contactDekRef'>,
  assent: { policyVersion: string | null; policyTextSha256?: string | null; policyTextLanguage?: string | null } | undefined,
  identity: { value: string } | undefined,
  organizerCredential: OrganizerKeys,
): Promise<CreatedInitiativeResult> {
  // The group's two keys are made first, and each stays on the cleanup list until this transaction claims
  // it, so the keys of a creation that fails are destroyed later by the closing process.
  const { contentDekRef, contactDekRef } = await app.keyManager.generateInitiativeDeks();
  const browserMade = organizerCredential;
  const keyHash = await hashSignIn(browserMade.signIn);
  const recoveryVerifierHash = await hashSignIn(browserMade.recovery.signIn);
  const recoverySelector = browserMade.recovery.selector;

  const client = await app.db.connect();
  try {
    await client.query('begin');
    const initiative = await insertInitiative(client, { ...params, contentDekRef, contactDekRef }, app.keyManager);

    // The organizer's member seat has no display name, and it carries the identity fingerprint of what
    // they proved, so the same person cannot also join the group as a second member.
    const identityDigest = identity
      ? computeIdentityDigest(await app.keyManager.deriveIdentityKey(contentDekRef, initiative.id), identity.value)
      : null;
    const organizerMember = await insertOrganizerParticipant(
      client,
      { initiativeId: initiative.id, identityDigest, contentDekRef, publicKey: browserMade.publicKey },
      app.keyManager,
    );

    // A group created with joining by the code alone gets a feed notice saying so as its first post.
    if (initiative.codeIsEnough && initiative.verificationMethod !== 'in_person') {
      await insertCodeIsEnoughOnNotice(client, initiative.id, app.keyManager);
    }

    const organizerCredentialId = await insertOrganizerCredential(
      client,
      {
        initiativeId: initiative.id,
        keyHash,
        participantId: organizerMember.id,
        assentAt: assent ? new Date() : null,
        policyVersion: assent?.policyVersion ?? null,
        policyTextSha256: assent?.policyTextSha256 ?? null,
        policyTextLanguage: assent?.policyTextLanguage ?? null,
        recovery: { selector: recoverySelector, verifierHash: recoveryVerifierHash },
        lockedKeys: { byKey: browserMade.privateKeyByKey, byRecovery: browserMade.recovery.privateKeyByRecovery },
      },
      app.keyManager,
    );
    await keepSecondHalf(client, { participantId: organizerMember.id, initiativeId: initiative.id }, browserMade.second ?? null, {
      key: browserMade.secondByKey, keyRecovery: browserMade.recovery.secondByRecovery,
    });
    const session = await issueSession(client, config, {
      initiativeId: initiative.id,
      role: 'organizer',
      subjectId: organizerCredentialId,
    });
    await claimDeks(client, [contentDekRef, contactDekRef]);
    await client.query('commit');

    await revokeReplacedSession(app.db, reply.request.cookies[ORGANIZER_REFRESH_COOKIE], { role: 'organizer', subjectId: organizerCredentialId });
    setOrganizerRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);

    return {
      initiativeId: initiative.id,
      organizerKey: null,
      recoveryCode: null,
      accessToken: session.accessToken,
      ...unlockOf(session),
    };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}
