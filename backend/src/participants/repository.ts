// How member rows are stored and read: the identity fingerprint, the name's encrypted and sealed forms
// with their keyed lookup values, a random handle, sign-in secrets as hashes, and contact details
// encrypted with the contact key. Also what the organizers and other members may read of a member.
import { deleteTrustForMember, type TrustKeyManager } from '../noShortcuts/trust.js';
import { answerLink, answerLinkKey, answerSeat, deleteAnswersForMember, seatLink, teamThreadLink, type AnswerKeyManager } from './answerLink.js';
import { unreadThreadLinks } from '../support/repository.js';
import type { Pool, PoolClient } from 'pg';
import { moveMarkers, readMarkerState, wireTime, type MarkerKeys, type Markers } from './readMarkers.js';
import { openPasswordHash, sealPasswordHash } from '../auth/passwordAtRest.js';
import { DEFAULT_AVATAR } from '../avatars.js';
import { UNDECRYPTABLE_USERNAME, bothUsernameDigests, computeUsernameDigest, computeUsernameHashDigest, decryptUsername, nameColumns, sealedNameOf, storedNameHash, type NameKey, type SealedName } from './username.js';
import { generateParticipantHandle } from './handle.js';
import { DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR, formatEmblem } from '../initiatives/emblems.js';
import { bumpMetricCounter } from '../metrics/counters.js';
import { hasVisiblePost } from '../posts/visibility.js';

type Queryable = Pool | PoolClient;

const UNIQUE_VIOLATION = '23505';
const MAX_HANDLE_ATTEMPTS = 5;

export type ParticipantKeyManager = {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
};

async function contentDekRefForInitiative(client: Queryable, initiativeId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  return rows[0]?.content_dek_ref ?? null;
}

async function sealedForParticipant(client: Queryable, km: Pick<ParticipantKeyManager, 'wrapDek'>, participantId: string, hash: string): Promise<string | null> {
  const dekRef = await contentDekRefForParticipant(client, participantId);
  return dekRef ? sealPasswordHash(km, dekRef, hash) : null;
}

async function contentDekRefForParticipant(client: Queryable, participantId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from initiatives i join participants p on p.initiative_id = i.id where p.id = $1',
    [participantId],
  );
  return rows[0]?.content_dek_ref ?? null;
}

async function decryptAvatar(km: Pick<ParticipantKeyManager, 'unwrapDek'>, dekRef: string, enc: Buffer | null): Promise<string> {
  if (!enc) return DEFAULT_AVATAR;
  try {
    return await km.unwrapDek(dekRef, enc);
  } catch {
    return DEFAULT_AVATAR;
  }
}

export class InitiativeFrozenError extends Error {
  constructor() {
    super('initiative_frozen');
    this.name = 'InitiativeFrozenError';
  }
}

export class InitiativeClosingError extends Error {
  constructor() {
    super('initiative_closing');
    this.name = 'InitiativeClosingError';
  }
}

export class ParticipantGoneError extends Error {
  constructor() {
    super('participant_gone');
    this.name = 'ParticipantGoneError';
  }
}

export type IdentityMethod = 'sso_google' | 'sso_microsoft' | 'email_code' | 'code';

export interface InsertParticipantParams {
  initiativeId: string;
  username: string | null;
  usernameHash?: string;
  passwordHash: string;
  identityDigest: string;
  identityMethod: IdentityMethod;
  notifyEmailEnc: Buffer | null;
  notifyPhoneEnc: Buffer | null;
  assentAt?: Date | null;
  policyVersion?: string | null;
  policyTextSha256?: string | null;
  policyTextLanguage?: string | null;
}

export interface Participant {
  id: string;
  initiativeId: string;
  handle: string;
  username: string | null;
}

export class DuplicateIdentityError extends Error {}
export class UsernameTakenError extends Error {}

function pgErrorInfo(err: unknown): { code?: string; constraint?: string } {
  if (typeof err === 'object' && err !== null) {
    const withFields = err as { code?: string; constraint?: string };
    return { code: withFields.code, constraint: withFields.constraint };
  }
  return {};
}

// Saves a new member: identity fingerprint, the name's lookup values, password hash, contact details as
// given (encrypted with the contact key) and a signup record encrypted with the content key. A join with
// the code alone starts unconfirmed. Each new member adds one to a platform-wide count, nothing more.
export async function insertParticipant(
  client: Queryable,
  params: InsertParticipantParams,
  km: ParticipantKeyManager,
): Promise<Participant> {
  const contentDekRef = await contentDekRefForInitiative(client, params.initiativeId);
  if (!contentDekRef) {
    throw new Error('Cannot insert a participant for unknown initiative');
  }

  const assentIso = params.assentAt ? params.assentAt.toISOString() : null;
  const signupMetaEnc = await km.wrapDek(
    contentDekRef,
    JSON.stringify({
      identityMethod: params.identityMethod,
      ageAttestedAt: assentIso,
      usAttestedAt: assentIso,
      termsVersion: params.policyVersion ?? null,
      termsSha256: params.policyTextSha256 ?? null,
      termsLanguage: params.policyTextLanguage ?? null,
      termsAcceptedAt: assentIso,
    }),
  );
  const avatarEnc = await km.wrapDek(contentDekRef, DEFAULT_AVATAR);

  const nameKey: NameKey | null = params.usernameHash !== undefined ? { usernameHash: params.usernameHash } : params.username ? { username: params.username } : null;
  const columns = nameKey === null ? null : await nameColumns(km, contentDekRef, params.initiativeId, nameKey);
  const usernameEnc = columns?.usernameEnc ?? null;
  const usernameHashEnc = columns?.usernameHashEnc ?? null;
  const passwordHashAtRest = params.passwordHash ? await sealPasswordHash(km, contentDekRef, params.passwordHash) : params.passwordHash;

  for (let attempt = 0; attempt < MAX_HANDLE_ATTEMPTS; attempt += 1) {
    const handle = generateParticipantHandle();
    try {
      const { rows } = await client.query<{ id: string; initiative_id: string; handle: string }>(
        `insert into participants
           (initiative_id, handle, username_enc, username_digest, password_hash, identity_digest, notify_email, notify_email_enc, notify_phone, notify_phone_enc, signup_meta_enc, avatar_enc, confirmed, username_hash_digest, username_hash_enc)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         on conflict (initiative_id, handle) do nothing
         returning id, initiative_id, handle`,
        [
          params.initiativeId,
          handle,
          usernameEnc,
          columns?.usernameDigest ?? null,
          passwordHashAtRest,
          params.identityDigest,
          params.notifyEmailEnc !== null,
          params.notifyEmailEnc,
          params.notifyPhoneEnc !== null,
          params.notifyPhoneEnc,
          signupMetaEnc,
          avatarEnc,
          params.identityMethod !== 'code',
          columns?.usernameHashDigest ?? null,
          usernameHashEnc,
        ],
      );
      const row = rows[0];
      if (!row) {
        if (attempt < MAX_HANDLE_ATTEMPTS - 1) continue;
        throw new Error(`Could not allocate a unique participant handle after ${MAX_HANDLE_ATTEMPTS} attempts`);
      }
      await bumpMetricCounter(client, 'account', 'member', 1);
      return { id: row.id, initiativeId: row.initiative_id, handle: row.handle, username: nameKey && 'username' in nameKey ? nameKey.username : null };
    } catch (err) {
      const { code, constraint } = pgErrorInfo(err);
      if (code === UNIQUE_VIOLATION) {
        if (constraint?.includes('handle')) continue;
        if (constraint?.includes('username')) {
          throw new UsernameTakenError('Username already taken for this initiative');
        }
        throw new DuplicateIdentityError('Participant already joined this initiative');
      }
      throw err;
    }
  }
  throw new Error(`Could not allocate a unique participant handle after ${MAX_HANDLE_ATTEMPTS} attempts`);
}

// The organizer's own member seat: no name or password, confirmed from the start, and carrying the
// identity fingerprint they proved, so the same person cannot also join as a second member.
export async function insertOrganizerParticipant(
  client: Queryable,
  params: {
    initiativeId: string;
    identityDigest: string | null;
    contentDekRef: string;
    publicKey?: string | null;
  },
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<{ id: string; handle: string }> {
  const avatarEnc = await km.wrapDek(params.contentDekRef, DEFAULT_AVATAR);
  const emblemEnc = await km.wrapDek(
    params.contentDekRef,
    formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR),
  );
  for (let attempt = 0; attempt < MAX_HANDLE_ATTEMPTS; attempt += 1) {
    const handle = generateParticipantHandle();
    try {
      const { rows } = await client.query<{ id: string; handle: string }>(
        `insert into participants (initiative_id, handle, is_organizer, identity_digest, avatar_enc, emblem_enc, confirmed, public_key)
         values ($1, $2, true, $3, $4, $5, true, $6)
         on conflict (initiative_id, handle) do nothing
         returning id, handle`,
        [params.initiativeId, handle, params.identityDigest, avatarEnc, emblemEnc, params.publicKey ?? null],
      );
      if (!rows[0]) {
        if (attempt < MAX_HANDLE_ATTEMPTS - 1) continue;
        throw new Error(`Could not allocate a unique participant handle after ${MAX_HANDLE_ATTEMPTS} attempts`);
      }
      const row = rows[0];
      return { id: row.id, handle: row.handle };
    } catch (err) {
      const { code, constraint } = pgErrorInfo(err);
      if (code === UNIQUE_VIOLATION) {
        if (constraint?.includes('handle')) continue;
        throw new DuplicateIdentityError('This person already holds a seat in this initiative');
      }
      throw err;
    }
  }
  throw new Error(`Could not allocate a unique participant handle after ${MAX_HANDLE_ATTEMPTS} attempts`);
}

// The seat an identity fingerprint already holds in a group, if any, and whether it is the organizer's.
export async function findParticipantByDigest(
  client: Queryable,
  initiativeId: string,
  identityDigest: string,
): Promise<{ id: string; isOrganizer: boolean } | null> {
  const { rows } = await client.query<{ id: string; is_organizer: boolean }>(
    'select id, is_organizer from participants where initiative_id = $1 and identity_digest = $2',
    [initiativeId, identityDigest],
  );
  const row = rows[0];
  return row ? { id: row.id, isOrganizer: row.is_organizer } : null;
}

export interface ParticipantCredential {
  authGeneration: number;
  id: string;
  passwordHash: string;
  passwordSalt: string | null;
  publicKey: string | null;
  privateKeyByPassword: string | null;
  isOrganizer: boolean;
}

// Accounts are found by the keyed lookup value of a name or of its hash, never by decrypting names. A
// seat with no password, such as the organizer's own, is never returned for a member sign-in.
export async function isUsernameTaken(
  client: Queryable,
  initiativeId: string,
  name: string | NameKey,
  km: Pick<ParticipantKeyManager, 'deriveDekSubkey'>,
): Promise<boolean> {
  const contentDekRef = await contentDekRefForInitiative(client, initiativeId);
  if (!contentDekRef) return false;
  const key: NameKey = typeof name === 'string' ? { username: name } : name;
  if ('usernameHash' in key) {
    const { rows } = await client.query('select 1 from participants where initiative_id = $1 and username_hash_digest = $2 limit 1', [
      initiativeId,
      await computeUsernameHashDigest(km, contentDekRef, key.usernameHash),
    ]);
    return rows.length > 0;
  }
  const { usernameDigest, usernameHashDigest } = await bothUsernameDigests(km, contentDekRef, initiativeId, key.username);
  const { rows } = await client.query(
    'select 1 from participants where initiative_id = $1 and (username_digest = $2 or username_hash_digest = $3) limit 1',
    [initiativeId, usernameDigest, usernameHashDigest],
  );
  return rows.length > 0;
}

async function usernameDigestFor(
  client: Queryable,
  initiativeId: string,
  name: string | NameKey,
  km: Pick<ParticipantKeyManager, 'deriveDekSubkey'>,
): Promise<{ column: 'username_digest' | 'username_hash_digest'; digest: string } | null> {
  const contentDekRef = await contentDekRefForInitiative(client, initiativeId);
  if (!contentDekRef) return null;
  const key: NameKey = typeof name === 'string' ? { username: name } : name;
  return 'usernameHash' in key
    ? { column: 'username_hash_digest', digest: await computeUsernameHashDigest(km, contentDekRef, key.usernameHash) }
    : { column: 'username_digest', digest: await computeUsernameDigest(km, contentDekRef, key.username) };
}

export async function findParticipantCredentialByUsername(
  client: Queryable,
  initiativeId: string,
  username: string | NameKey,
  km: Pick<ParticipantKeyManager, 'deriveDekSubkey' | 'unwrapDek'>,
): Promise<ParticipantCredential | null> {
  const found = await usernameDigestFor(client, initiativeId, username, km);
  if (found === null) return null;
  const { rows } = await client.query<{
    id: string;
    content_dek_ref: string;
    password_hash: string | null;
    auth_generation: number;
    password_salt: string | null;
    public_key: string | null;
    private_key_by_password: string | null;
    is_organizer: boolean;
  }>(
    `select p.id, i.content_dek_ref, p.password_hash, p.auth_generation, p.password_salt, p.public_key, p.private_key_by_password, p.is_organizer
       from participants p join initiatives i on i.id = p.initiative_id where p.initiative_id = $1 and p.${found.column} = $2`,
    [initiativeId, found.digest],
  );
  const row = rows[0];
  return row && row.password_hash !== null
    ? {
        id: row.id,
        passwordHash: (await openPasswordHash(km, row.content_dek_ref, row.password_hash)) ?? '',
        authGeneration: row.auth_generation,
        passwordSalt: row.password_salt,
        publicKey: row.public_key,
        privateKeyByPassword: row.private_key_by_password,
        isOrganizer: row.is_organizer,
      }
    : null;
}

export async function findParticipantCredentialById(
  client: Queryable,
  participantId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<{ passwordHash: string | null; passwordSalt: string | null } | null> {
  const { rows } = await client.query<{ password_hash: string | null; password_salt: string | null; content_dek_ref: string }>(
    `select p.password_hash, p.password_salt, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  return row ? { passwordHash: await openPasswordHash(km, row.content_dek_ref, row.password_hash), passwordSalt: row.password_salt } : null;
}

// A member's public key and their private key as locked by their password in the browser, which the
// server cannot open, for their own browser to unlock after sign-in.
export async function findMemberKeysById(
  client: Queryable,
  participantId: string,
): Promise<{ passwordSalt: string | null; publicKey: string | null; privateKeyByPassword: string | null } | null> {
  const { rows } = await client.query<{ password_salt: string | null; public_key: string | null; private_key_by_password: string | null }>(
    'select password_salt, public_key, private_key_by_password from participants where id = $1',
    [participantId],
  );
  const row = rows[0];
  return row ? { passwordSalt: row.password_salt, publicKey: row.public_key, privateKeyByPassword: row.private_key_by_password } : null;
}

// A recovery code is found by its selector and checked against a stored hash of its verifier. The key it
// unlocks is stored as the browser locked it and is never opened here.
export async function findRecoveryKeysBySelector(
  client: Queryable,
  selector: string,
): Promise<{
  participantId: string;
  initiativeId: string;
  verifierHash: string;
  passwordSalt: string | null;
  privateKeyByRecovery: string | null;
} | null> {
  const { rows } = await client.query<{
    id: string;
    initiative_id: string;
    recovery_verifier_hash: string | null;
    password_salt: string | null;
    private_key_by_recovery: string | null;
  }>(
    `select id, initiative_id, recovery_verifier_hash, password_salt, private_key_by_recovery
       from participants where recovery_selector = $1`,
    [selector],
  );
  const row = rows[0];
  if (!row || !row.recovery_verifier_hash) return null;
  return {
    participantId: row.id,
    initiativeId: row.initiative_id,
    verifierHash: row.recovery_verifier_hash,
    passwordSalt: row.password_salt,
    privateKeyByRecovery: row.private_key_by_recovery,
  };
}

export async function findRedeemedBySpentSelector(
  client: Queryable,
  selector: string,
  windowMs: number,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<{
  participantId: string;
  initiativeId: string;
  spentVerifierHash: string;
  passwordHash: string | null;
  recoverySelector: string | null;
} | null> {
  const { rows } = await client.query<{
    id: string;
    initiative_id: string;
    spent_recovery_verifier_hash: string | null;
    password_hash: string | null;
    recovery_selector: string | null;
    content_dek_ref: string;
  }>(
    `select p.id, p.initiative_id, p.spent_recovery_verifier_hash, p.password_hash, p.recovery_selector, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id
      where p.spent_recovery_selector = $1 and p.password_salt is not null
        and p.spent_recovery_at > now() - ($2::bigint * interval '1 millisecond')
      limit 1`,
    [selector, windowMs],
  );
  const row = rows[0];
  if (!row || !row.spent_recovery_verifier_hash) return null;
  return {
    participantId: row.id,
    initiativeId: row.initiative_id,
    spentVerifierHash: row.spent_recovery_verifier_hash,
    passwordHash: await openPasswordHash(km, row.content_dek_ref, row.password_hash),
    recoverySelector: row.recovery_selector,
  };
}

// Spending a recovery code stores the new password hash and the key as the browser locked it again, once
// only, and moves the account's sign-in generation, which ends its older sessions.
export async function redeemRecoveryCodeKeepingKeys(
  client: Queryable,
  participantId: string,
  params: {
    presentedSelector: string;
    passwordHash: string;
    privateKeyByPassword: string;
    nextSelector: string;
    nextVerifierHash: string;
    privateKeyByRecovery: string;
  },
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<boolean> {
  const passwordHash = await sealedForParticipant(client, km, participantId, params.passwordHash);
  if (passwordHash === null) return false;
  const { rows } = await client.query<{ id: string }>(
    `update participants
        set password_hash = $2,
            private_key_by_password = $3,
            recovery_selector = $4,
            recovery_verifier_hash = $5,
            private_key_by_recovery = $6,
            recovery_code_acknowledged = false,
            auth_generation = auth_generation + 1,
            spent_recovery_selector = recovery_selector,
            spent_recovery_verifier_hash = recovery_verifier_hash,
            spent_recovery_at = now()
      where id = $1 and recovery_selector = $7 and password_salt is not null
      returning id`,
    [
      participantId,
      passwordHash,
      params.privateKeyByPassword,
      params.nextSelector,
      params.nextVerifierHash,
      params.privateKeyByRecovery,
      params.presentedSelector,
    ],
  );
  return rows.length > 0;
}

// The email reset sets a new password and a new key pair, since the old private key opens only with the
// forgotten password or the recovery code. It never applies to the organizer's seat.
export async function resetPasswordWithNewKeys(
  client: Queryable,
  participantId: string,
  params: {
    passwordHash: string;
    salt: string;
    publicKey: string;
    privateKeyByPassword: string;
    selector: string;
    verifierHash: string;
    privateKeyByRecovery: string;
  },
  expectedGeneration: number,
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<boolean> {
  const passwordHash = await sealedForParticipant(client, km, participantId, params.passwordHash);
  if (passwordHash === null) return false;
  const { rowCount } = await client.query(
    `update participants
        set password_hash = $2,
            password_salt = $3,
            public_key = $4,
            private_key_by_password = $5,
            recovery_selector = $6,
            recovery_verifier_hash = $7,
            private_key_by_recovery = $8,
            recovery_code_acknowledged = false,
            auth_generation = auth_generation + 1,
            spent_recovery_selector = null,
            spent_recovery_verifier_hash = null,
            spent_recovery_at = null
      where id = $1 and auth_generation = $9
        and not is_organizer`,
    [
      participantId,
      passwordHash,
      params.salt,
      params.publicKey,
      params.privateKeyByPassword,
      params.selector,
      params.verifierHash,
      params.privateKeyByRecovery,
      expectedGeneration,
    ],
  );
  return (rowCount ?? 0) > 0;
}

export async function setRecoveryCodeWithKey(
  client: Queryable,
  participantId: string,
  params: { selector: string; verifierHash: string; privateKeyByRecovery: string },
  sessionGeneration: number,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `update participants
        set recovery_selector = $2, recovery_verifier_hash = $3, private_key_by_recovery = $4,
            recovery_code_acknowledged = false
      where id = $1 and auth_generation = $5 and password_salt is not null`,
    [participantId, params.selector, params.verifierHash, params.privateKeyByRecovery, sessionGeneration],
  );
  return (rowCount ?? 0) > 0;
}

export interface ParticipantSelf {
  handle: string;
  coOrganizerState: CoOrganizerState;
  isOrganizer: boolean;
  emblem: string | null;
  coOrganizerRevokedUnseen: boolean;
  username: string | null;
  name: SealedName | null;
  nameSelf: string | null;
  nameHash: string | null;
  identityNoticeDismissedAt: string | null;
  acceptedPolicyVersion: string | null;
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
  hasRecoveryCode: boolean;
  recoveryCodeAcknowledged: boolean;
  strikeCommitted: boolean;
  strikeChangedAt: string | null;
  meetingCommitted: boolean;
  testCommitted: boolean;
  testTookPart: boolean;
  pledged: boolean;
  confirmed: boolean;
  canPost: boolean;
  mute: { byGroup: boolean; byTeam: boolean; teamCaseRef: string | null };
  avatar: string;
}

export async function recoverySelectorTaken(client: Queryable, selector: string): Promise<boolean> {
  const { rowCount } = await client.query('select 1 from participants where recovery_selector = $1', [selector]);
  return (rowCount ?? 0) > 0;
}

// Stores a new member's sign-in hash and keys at sign-up: the public key, and the private key as the
// browser locked it by password and by recovery code. Only onto a row that has none yet.
export async function storeMemberKeys(
  client: Queryable,
  participantId: string,
  keys: {
    passwordHash: string;
    salt: string;
    publicKey: string;
    privateKeyByPassword: string;
    recoverySelector: string;
    recoveryVerifierHash: string;
    privateKeyByRecovery: string;
  },
  provedGeneration: number,
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<boolean> {
  const passwordHash = await sealedForParticipant(client, km, participantId, keys.passwordHash);
  if (passwordHash === null) return false;
  const params: unknown[] = [
    participantId,
    passwordHash,
    keys.salt,
    keys.publicKey,
    keys.privateKeyByPassword,
    keys.recoverySelector,
    keys.recoveryVerifierHash,
    keys.privateKeyByRecovery,
    provedGeneration,
  ];
  const { rowCount } = await client.query(
    `update participants
        set password_hash = $2, password_salt = $3, public_key = $4, private_key_by_password = $5,
            recovery_selector = $6, recovery_verifier_hash = $7, private_key_by_recovery = $8,
            recovery_code_acknowledged = false
      where id = $1 and password_salt is null and auth_generation = $9
        and (public_key = $4 or not is_organizer)`,
    params,
  );
  return (rowCount ?? 0) > 0;
}

export async function clearSpentRecoveryCode(
  client: Queryable,
  participantId: string,
  provedGeneration: number,
): Promise<void> {
  await client.query(
    `update participants
        set spent_recovery_selector = null,
            spent_recovery_verifier_hash = null,
            spent_recovery_at = null
      where id = $1 and spent_recovery_selector is not null and auth_generation = $2`,
    [participantId, provedGeneration],
  );
}

export async function acknowledgeRecoveryCode(client: Queryable, participantId: string): Promise<void> {
  await client.query('update participants set recovery_code_acknowledged = true where id = $1', [participantId]);
}

// Finds a member for a reset through their own contact, by the name's lookup value. Never the organizer's
// seat.
export async function findParticipantForContactReset(
  client: Queryable,
  initiativeId: string,
  username: string | NameKey,
  km: Pick<ParticipantKeyManager, 'deriveDekSubkey'>,
): Promise<{ participantId: string } | null> {
  const found = await usernameDigestFor(client, initiativeId, username, km);
  if (found === null) return null;
  const { rows } = await client.query<{ id: string }>(
    `select id from participants
      where initiative_id = $1 and ${found.column} = $2 and not is_organizer`,
    [initiativeId, found.digest],
  );
  const row = rows[0];
  return row ? { participantId: row.id } : null;
}

export async function findPasswordlessFormerOrganizerByUsername(
  client: Queryable,
  initiativeId: string,
  username: string | NameKey,
  km: Pick<ParticipantKeyManager, 'deriveDekSubkey'>,
): Promise<string | null> {
  const found = await usernameDigestFor(client, initiativeId, username, km);
  if (found === null) return null;
  const { rows } = await client.query<{ id: string }>(
    `select id from participants
      where initiative_id = $1 and ${found.column} = $2
        and password_hash is null and former_organizer_at is not null and not is_organizer`,
    [initiativeId, found.digest],
  );
  return rows[0]?.id ?? null;
}

export async function readUsernameForRecovery(
  client: Queryable,
  participantId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<string | null> {
  const { rows } = await client.query<{ username_enc: Buffer | null; content_dek_ref: string }>(
    `select p.username_enc, ini.content_dek_ref
       from participants p join initiatives ini on ini.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  return decryptUsername(km, row.content_dek_ref, row.username_enc);
}

async function ownAnswerFlags(
  client: Queryable,
  km: AnswerKeyManager,
  dekRef: string,
  participantId: string,
): Promise<{ strike_committed: boolean; meeting_committed: boolean; test_committed: boolean; test_took_part: boolean; pledged: boolean; strike_changed_at: Date | null }> {
  const key = await answerLinkKey(km, dekRef);
  const link = (table: 'strike' | 'meeting' | 'test' | 'pledge') => answerLink(key, table, '', participantId);
  const { rows } = await client.query<{
    strike_committed: boolean;
    meeting_committed: boolean;
    test_committed: boolean;
    test_took_part: boolean;
    pledged: boolean;
    strike_changed_at: Date | null;
  }>(
    `select exists(select 1 from strike_commitments where member_link = $1) as strike_committed,
            exists(select 1 from meeting_commitments where member_link = $2) as meeting_committed,
            exists(select 1 from test_commitments where member_link = $3 and committed_from is not null) as test_committed,
            exists(select 1 from test_commitments where member_link = $3 and took_part_from is not null) as test_took_part,
            exists(select 1 from authorization_pledges where member_link = $4) as pledged,
            (select i.strike_rescheduled_at
               from participants p
               join initiatives i on i.id = p.initiative_id
               join strike_commitments sc2 on sc2.member_link = $1
              where p.id = $5
                and i.strike_rescheduled_at is not null
                and sc2.committed_at <= i.strike_rescheduled_at
              limit 1) as strike_changed_at`,
    [link('strike'), link('meeting'), link('test'), link('pledge'), participantId],
  );
  return rows[0]!;
}

// A member's own record, for them: handle, name, which notification channels are on (never the contact
// itself), their own commitments and pledge, whether they are confirmed, and which kind of mute applies,
// never who muted them.
export async function findParticipantSelf(
  client: Queryable,
  participantId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'> & AnswerKeyManager,
): Promise<ParticipantSelf | null> {
  const { rows } = await client.query<{
    handle: string;
    co_organizer_state: CoOrganizerState;
    co_organizer_revoked_unseen: boolean;
    is_organizer: boolean;
    emblem_enc: Buffer | null;
    username_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    username_self: Buffer | null;
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_phone: boolean;
    notify_lang: string | null;
    strike_committed: boolean;
    strike_changed_at: Date | null;
    meeting_committed: boolean;
    test_committed: boolean;
    test_took_part: boolean;
    pledged: boolean;
    confirmed: boolean;
    can_post: boolean;
    operator_muted: boolean;
    operator_mute_ref: string | null;
    avatar_enc: Buffer | null;
    content_dek_ref: string;
    has_recovery_code: boolean;
    recovery_code_acknowledged: boolean;
    identity_notice_dismissed_at: Date | null;
    signup_meta_enc: Buffer | null;
  }>(
    `select p.handle, p.co_organizer_state, p.co_organizer_revoked_unseen, p.is_organizer, p.emblem_enc, p.username_enc, p.username_sealed, p.username_hash_enc, p.username_self, p.notify_email, p.notify_email_digests, p.notify_phone, p.notify_lang, p.can_post, p.operator_muted, p.operator_mute_ref, p.avatar_enc, p.confirmed,
            (p.recovery_selector is not null) as has_recovery_code,
            p.recovery_code_acknowledged,
            p.identity_notice_dismissed_at,
            p.signup_meta_enc,
            ini.content_dek_ref
     from participants p join initiatives ini on ini.id = p.initiative_id where p.id = $1`,
    [participantId],
  );
  const found = rows[0];
  const answers = found ? await ownAnswerFlags(client, km, found.content_dek_ref, participantId) : null;
  const row = found && answers ? { ...found, ...answers } : undefined;
  return row
    ? {
        handle: row.handle,
        coOrganizerState: row.co_organizer_state,
        isOrganizer: row.is_organizer,
        coOrganizerRevokedUnseen: row.co_organizer_revoked_unseen,
        emblem: row.emblem_enc ? await km.unwrapDek(row.content_dek_ref, row.emblem_enc) : null,
        username: await decryptUsername(km, row.content_dek_ref, row.username_enc),
        name: await sealedNameOf(km, row.content_dek_ref, row.handle, row.username_sealed, row.username_hash_enc),
        nameSelf: row.username_self ? await km.unwrapDek(row.content_dek_ref, row.username_self).catch(() => null) : null,
        nameHash: row.username_hash_enc ? await km.unwrapDek(row.content_dek_ref, row.username_hash_enc).catch(() => null) : null,
        notifyEmail: row.notify_email,
        notifyEmailDigests: row.notify_email_digests,
        notifyPhone: row.notify_phone,
        notifyLang: row.notify_lang,
        hasRecoveryCode: row.has_recovery_code,
        recoveryCodeAcknowledged: row.recovery_code_acknowledged,
        strikeCommitted: row.strike_committed,
        strikeChangedAt: row.strike_changed_at ? row.strike_changed_at.toISOString() : null,
        meetingCommitted: row.meeting_committed,
        testCommitted: row.test_committed,
        testTookPart: row.test_took_part,
        pledged: row.pledged,
        confirmed: row.confirmed,
        mute: {
          byGroup: !row.can_post && !row.is_organizer,
          byTeam: row.operator_muted,
          teamCaseRef: row.operator_muted ? row.operator_mute_ref : null,
        },
        canPost: !(row.operator_muted || (!row.can_post && !row.is_organizer)),
        avatar: await decryptAvatar(km, row.content_dek_ref, row.avatar_enc),
        identityNoticeDismissedAt: row.identity_notice_dismissed_at
          ? row.identity_notice_dismissed_at.toISOString()
          : null,
        acceptedPolicyVersion: await acceptedPolicyVersion(km, row.content_dek_ref, row.signup_meta_enc),
      }
    : null;
}

interface SignupMeta {
  identityMethod?: string;
  ageAttestedAt?: string | null;
  usAttestedAt?: string | null;
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  termsSha256?: string | null;
  termsLanguage?: string | null;
  priorAcceptances?: Array<{
    version: string | null;
    acceptedAt: string | null;
    sha256?: string | null;
    language?: string | null;
  }>;
}

async function acceptedPolicyVersion(
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
  contentDekRef: string,
  signupMetaEnc: Buffer | null,
): Promise<string | null> {
  if (!signupMetaEnc) return null;
  try {
    return (JSON.parse(await km.unwrapDek(contentDekRef, signupMetaEnc)) as SignupMeta).termsVersion ?? null;
  } catch {
    return null;
  }
}

export async function acceptedMemberPolicyVersion(
  db: Queryable,
  participantId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<string | null> {
  const { rows } = await db.query<{ signup_meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.signup_meta_enc, ini.content_dek_ref
       from participants p join initiatives ini on ini.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  return acceptedPolicyVersion(km, row.content_dek_ref, row.signup_meta_enc);
}

export class AttestationUnreadableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('refusing to overwrite an unreadable attestation record', options);
    this.name = 'AttestationUnreadableError';
  }
}

// A member's acceptance of the terms is kept in their signup record, encrypted with the content key: the
// version, the SHA-256 of the text shown, its language and the time, with each earlier acceptance kept. A
// record that cannot be read is never overwritten.
export async function recordPolicyAcceptance(
  db: Queryable,
  participantId: string,
  version: string,
  textSha256: string,
  language: string,
  km: ParticipantKeyManager,
): Promise<{ changed: boolean }> {
  const { rows } = await db.query<{ signup_meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.signup_meta_enc, ini.content_dek_ref
       from participants p join initiatives ini on ini.id = p.initiative_id
      where p.id = $1 for update of p`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return { changed: false };

  let meta: SignupMeta = {};
  if (row.signup_meta_enc) {
    try {
      meta = JSON.parse(await km.unwrapDek(row.content_dek_ref, row.signup_meta_enc)) as SignupMeta;
    } catch (err) {
      throw new AttestationUnreadableError({ cause: err });
    }
  }
  if (meta.termsVersion === version && meta.termsSha256 === textSha256 && meta.termsLanguage === language) {
    return { changed: false };
  }

  const prior = meta.priorAcceptances ?? [];
  if (meta.termsVersion !== undefined && meta.termsVersion !== null) {
    prior.push({
      version: meta.termsVersion,
      acceptedAt: meta.termsAcceptedAt ?? null,
      sha256: meta.termsSha256 ?? null,
      language: meta.termsLanguage ?? null,
    });
  }
  const updated: SignupMeta = {
    ...meta,
    termsVersion: version,
    termsSha256: textSha256,
    termsLanguage: language,
    termsAcceptedAt: new Date().toISOString(),
    priorAcceptances: prior,
  };
  await db.query('update participants set signup_meta_enc = $2 where id = $1', [
    participantId,
    await km.wrapDek(row.content_dek_ref, JSON.stringify(updated)),
  ]);
  return { changed: true };
}

// A rename writes the new name's lookup values and its copy sealed to the member's own key, and drops the
// copy of the old name sealed with the group key. The new name must be free in the group.
export async function updateParticipantUsername(
  client: Queryable,
  participantId: string,
  name: string | NameKey,
  km: Pick<ParticipantKeyManager, 'wrapDek' | 'deriveDekSubkey'>,
  selfCopy: string | null = null,
): Promise<void> {
  const dekRef = await contentDekRefForParticipant(client, participantId);
  if (!dekRef) return;
  const initiativeId = (await client.query<{ initiative_id: string }>('select initiative_id from participants where id = $1', [participantId])).rows[0]?.initiative_id;
  if (!initiativeId) return;
  const columns = await nameColumns(km, dekRef, initiativeId, typeof name === 'string' ? { username: name } : name);
  const [enc, digests, hashEnc] = [columns.usernameEnc, { usernameDigest: columns.usernameDigest, usernameHashDigest: columns.usernameHashDigest }, columns.usernameHashEnc];
  const selfEnc = selfCopy === null ? null : await km.wrapDek(dekRef, selfCopy);
  try {
    await client.query(
      `update participants set username_enc = $2, username_digest = $3, username_hash_digest = $4, username_hash_enc = $5,
              username_sealed = null, username_self = $6
        where id = $1`,
      [participantId, enc, digests.usernameDigest, digests.usernameHashDigest, hashEnc, selfEnc],
    );
  } catch (err) {
    const { code } = pgErrorInfo(err);
    if (code === UNIQUE_VIOLATION) throw new UsernameTakenError('Username already taken for this initiative');
    throw err;
  }
}

// The sealed copies of one member's name, as their app wrote them. The server removes only its own layer
// of encryption and cannot open them.
export async function readSealedUsername(
  client: Queryable,
  participantId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<{ sealed: string | null; self: string | null; hasName: boolean; hash: string | null } | null> {
  const { rows } = await client.query<{ content_dek_ref: string; username_sealed: Buffer | null; username_self: Buffer | null; username_hash_enc: Buffer | null; has_name: boolean }>(
    `select i.content_dek_ref, p.username_sealed, p.username_self, p.username_hash_enc, (p.username_hash_digest is not null or p.username_enc is not null) as has_name
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  const [sealed, self, hash] = await Promise.all([
    row.username_sealed ? km.unwrapDek(row.content_dek_ref, row.username_sealed) : null,
    row.username_self ? km.unwrapDek(row.content_dek_ref, row.username_self) : null,
    row.username_hash_enc ? km.unwrapDek(row.content_dek_ref, row.username_hash_enc).catch(() => null) : null,
  ]);
  return { sealed, self, hasName: row.has_name, hash };
}

// Stores the app's sealed copies of a member's name, only if they are of the name held now. Once both
// copies are held, the readable name and its lookup value are deleted.
export async function writeSealedUsername(
  client: Queryable,
  participantId: string,
  copies: { sealed?: string; self?: string },
  forHash: string,
  km: Pick<ParticipantKeyManager, 'wrapDek' | 'unwrapDek' | 'deriveDekSubkey'>,
): Promise<'written' | 'no_username' | 'name_changed'> {
  const { rows } = await client.query<{ initiative_id: string; content_dek_ref: string; username_hash_enc: Buffer | null; username_enc: Buffer | null }>(
    `select p.initiative_id, i.content_dek_ref, p.username_hash_enc, p.username_enc
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1
        for update of p`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return 'no_username';
  const held = await storedNameHash(km, row.content_dek_ref, row.initiative_id, { usernameHashEnc: row.username_hash_enc, usernameEnc: row.username_enc });
  if (held === null) return 'no_username';
  if (held !== forHash) return 'name_changed';
  const dekRef = row.content_dek_ref;
  const [sealed, self] = await Promise.all([
    copies.sealed !== undefined ? km.wrapDek(dekRef, copies.sealed) : null,
    copies.self !== undefined ? km.wrapDek(dekRef, copies.self) : null,
  ]);
  const result = await client.query(
    `update participants
        set username_sealed = coalesce($2, username_sealed), username_self = coalesce($3, username_self)
      where id = $1 and (username_hash_digest is not null or username_enc is not null)`,
    [participantId, sealed, self],
  );
  if ((result.rowCount ?? 0) === 0) return 'no_username';
  const [hashDigest, hashEnc] = await Promise.all([computeUsernameHashDigest(km, dekRef, forHash), km.wrapDek(dekRef, forHash)]);
  await client.query(
    `update participants
        set username_enc = null, username_digest = null,
            username_hash_digest = coalesce(username_hash_digest, $2), username_hash_enc = coalesce(username_hash_enc, $3)
      where id = $1 and username_sealed is not null and username_self is not null and username_enc is not null`,
    [participantId, hashDigest, hashEnc],
  );
  return 'written';
}

export type CoOrganizerState = 'none' | 'pending' | 'accepted' | 'declined';

// Invites a member to become a co-organizer, by handle, never the organizer's own seat. Ending the role
// or withdrawing the invitation also removes their emblem, and they are told only if they held the role.
export async function inviteCoOrganizer(client: Queryable, initiativeId: string, handle: string): Promise<string | null> {
  const result = await client.query<{ id: string }>(
    `update participants
        set co_organizer_state = 'pending', co_organizer_decided_at = null, co_organizer_outcome_ack = true,
            co_organizer_revoked_unseen = false
      where initiative_id = $1 and handle = $2 and not is_organizer
        and co_organizer_state in ('none', 'declined')
      returning id`,
    [initiativeId, handle],
  );
  return result.rows[0]?.id ?? null;
}

export async function revokeCoOrganizer(client: Queryable, initiativeId: string, handle: string): Promise<string | null> {
  const result = await client.query<{ id: string }>(
    `update participants
        set co_organizer_state = 'none', co_organizer_decided_at = null, co_organizer_outcome_ack = true,
            emblem_enc = null,
            co_organizer_revoked_unseen = (co_organizer_state = 'accepted')
      where initiative_id = $1 and handle = $2 and co_organizer_state <> 'none'
      returning id`,
    [initiativeId, handle],
  );
  return result.rows[0]?.id ?? null;
}

// Removes a member's Verified mark and their copies of the Verified chat's keys from their encrypted
// organizing record, when they become a co-organizer and again when that role ends.
export async function endVerifiedMark(client: Queryable, km: Pick<ParticipantKeyManager, 'wrapDek' | 'unwrapDek'>, participantId: string): Promise<boolean> {
  const { rows } = await client.query<{ organizing_meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.organizing_meta_enc, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1 for update of p`,
    [participantId],
  );
  const row = rows[0];
  if (!row?.organizing_meta_enc) return false;
  let meta: Record<string, unknown>;
  try {
    const parsed = JSON.parse(await km.unwrapDek(row.content_dek_ref, row.organizing_meta_enc)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    meta = parsed as Record<string, unknown>;
  } catch {
    return false;
  }
  if (!('verifiedAt' in meta) && !('verifiedKey' in meta)) return false;
  const rest = { ...meta };
  delete rest.verifiedAt;
  delete rest.verifiedKey;
  await client.query('update participants set organizing_meta_enc = $2 where id = $1', [
    participantId,
    await km.wrapDek(row.content_dek_ref, JSON.stringify(rest)),
  ]);
  return true;
}

// A co-organizer may set their own emblem, encrypted with the content key, only while they hold the role.
export async function setCoOrganizerEmblem(
  client: Queryable,
  participantId: string,
  emblem: string | null,
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<boolean> {
  const dekRef = await contentDekRefForParticipant(client, participantId);
  if (!dekRef) return false;
  const emblemEnc = emblem === null ? null : await km.wrapDek(dekRef, emblem);
  const result = await client.query(
    `update participants set emblem_enc = $2 where id = $1 and co_organizer_state = 'accepted'`,
    [participantId, emblemEnc],
  );
  return (result.rowCount ?? 0) > 0;
}

// The invited member accepts or declines a pending invitation. Accepting ends any Verified mark and gives
// them the default emblem. The organizer then sees the outcome by handle and name until dismissing it.
export async function answerCoOrganizerInvite(
  client: Queryable,
  participantId: string,
  accept: boolean,
  km?: Pick<ParticipantKeyManager, 'wrapDek' | 'unwrapDek'>,
): Promise<boolean> {
  const result = await client.query(
    `update participants
        set co_organizer_state = $2, co_organizer_decided_at = now(), co_organizer_outcome_ack = false
      where id = $1 and co_organizer_state = 'pending'`,
    [participantId, accept ? 'accepted' : 'declined'],
  );
  const answered = (result.rowCount ?? 0) > 0;
  if (answered && accept && km) await endVerifiedMark(client, km, participantId);
  if (answered && accept && km) {
    const dekRef = await contentDekRefForParticipant(client, participantId);
    if (dekRef) {
      const emblemEnc = await km.wrapDek(dekRef, formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR));
      await client.query('update participants set emblem_enc = $2 where id = $1', [participantId, emblemEnc]);
    }
  }
  return answered;
}

export async function ackCoOrganizerOutcome(client: Queryable, initiativeId: string, handle: string): Promise<boolean> {
  const result = await client.query(
    'update participants set co_organizer_outcome_ack = true where initiative_id = $1 and handle = $2',
    [initiativeId, handle],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function pendingCoOrganizerOutcomes(
  client: Queryable,
  initiativeId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<Array<{ handle: string; username: string | null; name: SealedName | null; accepted: boolean }>> {
  const { rows } = await client.query<{
    handle: string;
    username_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    co_organizer_state: string;
    content_dek_ref: string;
  }>(
    `select p.handle, p.username_enc, p.username_sealed, p.username_hash_enc, p.co_organizer_state, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.co_organizer_outcome_ack = false
        and p.co_organizer_state in ('accepted', 'declined')
      order by p.co_organizer_decided_at`,
    [initiativeId],
  );
  return Promise.all(
    rows.map(async (r) => ({
      handle: r.handle,
      username: await decryptUsername(km, r.content_dek_ref, r.username_enc),
      name: await sealedNameOf(km, r.content_dek_ref, r.handle, r.username_sealed, r.username_hash_enc),
      accepted: r.co_organizer_state === 'accepted',
    })),
  );
}

export async function ackCoOrganizerRevoked(client: Queryable, participantId: string): Promise<void> {
  await client.query('update participants set co_organizer_revoked_unseen = false where id = $1', [participantId]);
}

export async function setParticipantAvatar(
  client: Queryable,
  participantId: string,
  avatar: string,
  km: Pick<ParticipantKeyManager, 'wrapDek'>,
): Promise<void> {
  const dekRef = await contentDekRefForParticipant(client, participantId);
  if (!dekRef) return;
  const avatarEnc = await km.wrapDek(dekRef, avatar);
  await client.query('update participants set avatar_enc = $2 where id = $1', [participantId, avatarEnc]);
}

// A member may post only while neither the organizers' posting switch nor an operator's mute stops them.
export async function getParticipantCanPost(client: Queryable, participantId: string): Promise<boolean | null> {
  const { rows } = await client.query<{ can_post: boolean }>(
    'select (can_post and not operator_muted) as can_post from participants where id = $1',
    [participantId],
  );
  return rows[0]?.can_post ?? null;
}

export async function isParticipantLead(client: Queryable, participantId: string): Promise<boolean> {
  const { rows } = await client.query<{ is_lead: boolean }>(
    `select (is_organizer or co_organizer_state = 'accepted') as is_lead from participants where id = $1`,
    [participantId],
  );
  return rows[0]?.is_lead ?? false;
}

// An operator's mute is stored with the report case it was made on. The organizers cannot lift it.
export async function setOperatorMute(
  client: Queryable,
  participantId: string,
  state: { muted: true; caseRef: string } | { muted: false },
): Promise<boolean> {
  const result = await client.query(
    'update participants set operator_muted = $2, operator_mute_ref = $3 where id = $1',
    [participantId, state.muted, state.muted ? state.caseRef : null],
  );
  return (result.rowCount ?? 0) > 0;
}

// The organizers' posting switch for a member, by handle. It never applies to the organizer or an accepted
// co-organizer, and it leaves an operator's mute alone.
export async function setParticipantCanPostByHandle(
  client: Queryable,
  initiativeId: string,
  handle: string,
  canPost: boolean,
): Promise<string | null> {
  const result = await client.query<{ id: string }>(
    `update participants set can_post = $3
      where initiative_id = $1 and handle = $2 and not is_organizer and co_organizer_state <> 'accepted'
      returning id`,
    [initiativeId, handle, canPost],
  );
  return result.rows[0]?.id ?? null;
}

// Sets a member's own notification contact, which arrives encrypted with the contact key. The web server
// can write the contact but not read it, so only the on or off flags and the language come back. A new
// address clears an earlier undeliverable mark.
export async function updateNotifyPreference(
  client: Queryable,
  initiativeId: string,
  participantId: string,
  values: { emailEnc?: Buffer | null; emailDigests?: boolean; phoneEnc?: Buffer | null; lang?: string | null },
): Promise<{
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
}> {
  const sets: string[] = [];
  const params: unknown[] = [participantId, initiativeId];
  const push = (column: string, value: unknown): void => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (values.emailEnc !== undefined) {
    push('notify_email', values.emailEnc !== null);
    push('notify_email_enc', values.emailEnc);
    push('notify_email_undeliverable_at', null);
  }
  const emailDigests = values.emailEnc === null ? true : values.emailDigests;
  if (emailDigests !== undefined) push('notify_email_digests', emailDigests);
  else if (values.emailEnc !== undefined) {
    sets.push(
      'notify_email_digests = case when notify_email_undeliverable_at is not null'
        + ' then true else notify_email_digests end',
    );
  }
  if (values.phoneEnc !== undefined) {
    push('notify_phone', values.phoneEnc !== null);
    push('notify_phone_enc', values.phoneEnc);
  }
  if (values.lang !== undefined) push('notify_lang', values.lang);

  const columns = 'notify_email, notify_email_digests, notify_phone, notify_lang';
  const { rows } = await client.query<{
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_phone: boolean;
    notify_lang: string | null;
  }>(
    sets.length === 0
      ?
        `select ${columns} from participants where id = $1 and initiative_id = $2`
      : `update participants set ${sets.join(', ')}
          where id = $1 and initiative_id = $2
          returning ${columns}`,
    params,
  );
  const row = rows[0];
  return {
    notifyEmail: row?.notify_email ?? false,
    notifyEmailDigests: row?.notify_email_digests ?? true,
    notifyPhone: row?.notify_phone ?? false,
    notifyLang: row?.notify_lang ?? null,
  };
}

// Marks a member present at a strike, keeping the time of their first check-in. Ending or scheduling a
// strike clears every check-in, and the group's check-ins are read here only as a count.
export async function markCheckedIn(
  client: Queryable,
  initiativeId: string,
  participantId: string,
  km: AnswerKeyManager,
): Promise<Date | null> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return null;
  const link = seatLink(seat, 'checkin');
  const { rows: before } = await client.query<{ checked_in_at: Date }>(
    'update participants p set checked_in_at = null from participants o where p.id = o.id and p.id = $1 and o.checked_in_at is not null returning o.checked_in_at',
    [participantId],
  );
  await client.query(
    `insert into strike_checkins (initiative_id, member_link, confirmed, checked_in_at) values ($1, $2, $3, coalesce($4::timestamptz, now()))
     on conflict (member_link) do nothing`,
    [initiativeId, link, seat.confirmed, before[0]?.checked_in_at ?? null],
  );
  const { rows } = await client.query<{ checked_in_at: Date }>('select checked_in_at from strike_checkins where member_link = $1', [link]);
  return rows[0]?.checked_in_at ?? null;
}

// The member count. Shown beside a members list, it counts only members who joined before that list's
// cut-off time.
export async function countParticipants(
  client: Queryable,
  initiativeId: string,
  visibleAsOf: Date | null = null,
): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    'select count(*) as count from participants where initiative_id = $1 and ($2::timestamptz is null or joined_at < $2)',
    [initiativeId, visibleAsOf],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function clearCheckins(client: Queryable, initiativeId: string): Promise<void> {
  await client.query('delete from strike_checkins where initiative_id = $1', [initiativeId]);
  await client.query('update participants set checked_in_at = null where initiative_id = $1 and checked_in_at is not null', [initiativeId]);
}

export async function countCheckedIn(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `select (select count(*) from strike_checkins where initiative_id = $1)
          + (select count(*) from participants where initiative_id = $1 and checked_in_at is not null) as count`,
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

export type JoinedAtBucket = 'today' | 'this_week' | 'this_month' | 'earlier';

export interface OrganizerParticipantView {
  handle: string;
  username: string | null;
  name: SealedName | null;
  isOrganizer: boolean;
  coOrganizerState: CoOrganizerState;
  emblem: string | null;
  joinedAtBucket: JoinedAtBucket;
  canPost: boolean;
  avatar: string;
}

export const PARTICIPANTS_PAGE_SIZE = 100;
export const PARTICIPANTS_MAX_PAGE_SIZE = 200;

export interface OrganizerParticipantsPage {
  participants: OrganizerParticipantView[];
  hasMore: boolean;
  cursor: string | null;
}

function decParticipantOffset(cursor: string | null): number {
  const m = cursor ? /^o:(\d+)$/.exec(cursor) : null;
  return m ? Number(m[1]) : 0;
}
function encParticipantOffset(offset: number): string {
  return `o:${offset}`;
}

// The organizer's members list, a page at a time: handle, name, standing, emblem, avatar, whether they can
// post, and the join time only as a coarse bucket. Never contact details or check-ins. Leads first, then a
// random order, and only members who joined before the visibility cut-off.
export async function findParticipantsForOrganizer(
  client: Queryable,
  initiativeId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
  opts: { limit?: number; cursor?: string | null; visibleAsOf?: Date | null } = {},
): Promise<OrganizerParticipantsPage> {
  const limit = Math.min(Math.max(opts.limit ?? PARTICIPANTS_PAGE_SIZE, 1), PARTICIPANTS_MAX_PAGE_SIZE);
  const offset = decParticipantOffset(opts.cursor ?? null);
  const { rows } = await client.query<{
    handle: string;
    username_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    is_organizer: boolean;
    co_organizer_state: CoOrganizerState;
    co_organizer_revoked_unseen: boolean;
    emblem_enc: Buffer | null;
    joined_at_bucket: JoinedAtBucket;
    can_post: boolean;
    avatar_enc: Buffer | null;
    content_dek_ref: string;
  }>(
    `select
       p.handle,
       p.username_enc,
       p.username_sealed,
       p.username_hash_enc,
       p.is_organizer,
       p.co_organizer_state,
       p.emblem_enc,
       p.can_post,
       p.avatar_enc,
       ini.content_dek_ref,
       case
         when p.joined_at >= now() - interval '1 day' then 'today'
         when p.joined_at >= now() - interval '7 days' then 'this_week'
         when p.joined_at >= now() - interval '30 days' then 'this_month'
         else 'earlier'
       end as joined_at_bucket
     from participants p
     join initiatives ini on ini.id = p.initiative_id
     where p.initiative_id = $1
       and ($4::timestamptz is null or p.joined_at < $4)
     order by p.is_organizer desc, (p.co_organizer_state = 'accepted') desc, p.id
     limit $2 offset $3`,
    [initiativeId, limit + 1, offset, opts.visibleAsOf ?? null],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const participants = await Promise.all(
    page.map(async (row) => ({
      handle: row.handle,
      username: await decryptUsername(km, row.content_dek_ref, row.username_enc),
      name: await sealedNameOf(km, row.content_dek_ref, row.handle, row.username_sealed, row.username_hash_enc),
      isOrganizer: row.is_organizer,
      coOrganizerState: row.co_organizer_state,
      emblem: row.emblem_enc ? await decryptUsername(km, row.content_dek_ref, row.emblem_enc) : null,
      joinedAtBucket: row.joined_at_bucket,
      canPost: row.can_post,
      avatar: await decryptAvatar(km, row.content_dek_ref, row.avatar_enc),
    })),
  );
  return { participants, hasMore, cursor: hasMore ? encParticipantOffset(offset + limit) : null };
}

export const MEMBERS_WALL_PAGE_SIZE = 60;
export const MEMBERS_WALL_MAX_PAGE_SIZE = 200;

export interface MemberTile {
  avatar: string;
  username: string | null;
  name: SealedName | null;
  handle: string | null;
  isOrganizer: boolean;
  isCoOrganizer: boolean;
  emblem: string | null;
}

export type WallTile = MemberTile & { mine?: true };

export interface MembersWallPage {
  members: WallTile[];
  hasMore: boolean;
  cursor: string | null;
}

// The names of the organizer and the accepted co-organizers, who are named to members wherever they
// appear, for the @ picker.
export async function findLeadNames(
  client: Queryable,
  initiativeId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
): Promise<Array<{ username: string | null; name: SealedName | null }>> {
  const { rows } = await client.query<{
    handle: string;
    username_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    is_organizer: boolean;
    content_dek_ref: string;
  }>(
    `select p.handle, p.username_enc, p.username_sealed, p.username_hash_enc, p.is_organizer, ini.content_dek_ref
       from participants p
       join initiatives ini on ini.id = p.initiative_id
      where p.initiative_id = $1
        and (p.is_organizer or p.co_organizer_state = 'accepted')
      order by p.is_organizer desc, p.handle asc`,
    [initiativeId],
  );
  const leads = await Promise.all(
    rows.map(async (r) => ({
      username: r.username_enc ? await decryptUsername(km, r.content_dek_ref, r.username_enc) : null,
      name: await sealedNameOf(km, r.content_dek_ref, r.handle, r.username_sealed, r.username_hash_enc),
    })),
  );
  return leads.filter((l) => (l.username !== null && l.username !== UNDECRYPTABLE_USERNAME) || l.name !== null);
}

// The members wall: every member's avatar, but a name and handle only for the organizers and for members
// with a visible post in the feed, and only those names are decrypted. Leads first, then a random order,
// and only members who joined before the visibility cut-off. The reader's own tile is marked for them.
export async function findMembersForWall(
  client: Queryable,
  initiativeId: string,
  km: Pick<ParticipantKeyManager, 'unwrapDek'>,
  opts: {
    limit?: number;
    cursor?: string | null;
    visibleAsOf?: Date | null;
    viewerParticipantId?: string | null;
  } = {},
): Promise<MembersWallPage> {
  const limit = Math.min(Math.max(opts.limit ?? MEMBERS_WALL_PAGE_SIZE, 1), MEMBERS_WALL_MAX_PAGE_SIZE);
  const offset = decParticipantOffset(opts.cursor ?? null);
  const { rows } = await client.query<{
    id: string;
    handle: string;
    username_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    is_organizer: boolean;
    is_co_organizer: boolean;
    emblem_enc: Buffer | null;
    avatar_enc: Buffer | null;
    content_dek_ref: string;
    has_posted: boolean;
  }>(
    `select
       p.id,
       p.handle,
       p.username_enc,
       p.username_sealed,
       p.username_hash_enc,
       p.is_organizer,
       (p.co_organizer_state = 'accepted') as is_co_organizer,
       p.emblem_enc,
       p.avatar_enc,
       ini.content_dek_ref,
       ${hasVisiblePost('p', `'all'`)} as has_posted
     from participants p
     join initiatives ini on ini.id = p.initiative_id
     where p.initiative_id = $1
       and ($4::timestamptz is null or p.joined_at < $4)
     -- LEADS first (the organizer, then accepted co-organizers), each a stable, content-free tiebreak,
     -- then the random-uuid order. This pins the people running the initiative to the top of page 1
     -- without reintroducing any ordering signal among the members themselves.
     order by p.is_organizer desc, (p.co_organizer_state = 'accepted') desc, p.id
     limit $2 offset $3`,
    [initiativeId, limit + 1, offset, opts.visibleAsOf ?? null],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const members = await Promise.all(
    page.map(async (row) => {
      const named = row.is_organizer || row.is_co_organizer || row.has_posted;
      return {
        avatar: await decryptAvatar(km, row.content_dek_ref, row.avatar_enc),
        username: named ? await decryptUsername(km, row.content_dek_ref, row.username_enc) : null,
        name: named ? await sealedNameOf(km, row.content_dek_ref, row.handle, row.username_sealed, row.username_hash_enc) : null,
        handle: named ? row.handle : null,
        isOrganizer: row.is_organizer,
        isCoOrganizer: row.is_co_organizer,
        emblem:
          (row.is_organizer || row.is_co_organizer) && row.emblem_enc
            ? await decryptUsername(km, row.content_dek_ref, row.emblem_enc)
            : null,
        ...(opts.viewerParticipantId && row.id === opts.viewerParticipantId ? { mine: true as const } : {}),
      };
    }),
  );
  return { members, hasMore, cursor: hasMore ? encParticipantOffset(offset + limit) : null };
}

export interface ParticipantSummary {
  totalParticipants: number;
  checkedInCount: number;
  notifyOptIn: { none: number; email: number; phone: number };
  newLast24h: number;
  newLast7d: number;
  unusualJoinActivity: boolean;
}

const UNUSUAL_JOIN_FIXED_THRESHOLD = 20;
const UNUSUAL_JOIN_RATE_MULTIPLIER = 5;
const UNUSUAL_JOIN_MIN_ABSOLUTE = 5;

// The visibility cut-off: the start of the current window, the same for every reader, so reading again
// within a window shows nothing new about when anyone joined.
export function rosterVisibleAsOf(windowMs: number, now: number = Date.now()): Date | null {
  if (windowMs <= 0) return null;
  return new Date(Math.floor(now / windowMs) * windowMs);
}

export function msUntilNextRosterMark(windowMs: number, now: number = Date.now()): number | null {
  if (windowMs <= 0) return null;
  return (Math.floor(now / windowMs) + 1) * windowMs - now;
}

export function msUntilShownAtRosterMark(madeAt: Date, windowMs: number, now: number = Date.now()): number | null {
  if (windowMs <= 0) return null;
  return Math.ceil(madeAt.getTime() / windowMs) * windowMs - now;
}

// The group's counts: members, check-ins, notification channels on, recent joins and an unusual-join flag,
// all as of the visibility cut-off. Never anything per member.
export async function summarizeParticipants(
  client: Queryable,
  initiativeId: string,
  visibleAsOf: Date | null = null,
): Promise<ParticipantSummary | null> {
  const { rows } = await client.query<{
    total_participants: string;
    checked_in_count: string;
    notify_none: string;
    notify_email: string;
    notify_phone: string;
    new_last_24h: string;
    new_last_7d: string;
    joins_last_hour: string;
    initiative_created_at: Date;
  }>(
    `select
       count(p.id) as total_participants,
       count(p.id) filter (where p.checked_in_at is not null)
         + (select count(*) from strike_checkins c
             where c.initiative_id = $1 and ($2::timestamptz is null or c.checked_in_at < $2)) as checked_in_count,
       count(p.id) filter (where not p.notify_email and not p.notify_phone) as notify_none,
       count(p.id) filter (where p.notify_email) as notify_email,
       count(p.id) filter (where p.notify_phone) as notify_phone,
       count(p.id) filter (where p.joined_at >= now() - interval '1 day') as new_last_24h,
       count(p.id) filter (where p.joined_at >= now() - interval '7 days') as new_last_7d,
       count(p.id) filter (where p.joined_at >= now() - interval '1 hour') as joins_last_hour,
       min(i.created_at) as initiative_created_at
     from initiatives i
     left join participants p
       on p.initiative_id = i.id
      and ($2::timestamptz is null or p.joined_at < $2)
     where i.id = $1
     group by i.id`,
    [initiativeId, visibleAsOf],
  );

  const row = rows[0];
  if (!row) {
    return null;
  }

  const joinsLastHour = Number(row.joins_last_hour);
  const totalParticipants = Number(row.total_participants);
  const hoursSinceCreation = Math.max(1, (Date.now() - row.initiative_created_at.getTime()) / (60 * 60 * 1000));
  const averageHourlyRate = totalParticipants / hoursSinceCreation;
  const unusualJoinActivity =
    joinsLastHour >= UNUSUAL_JOIN_FIXED_THRESHOLD ||
    (joinsLastHour >= UNUSUAL_JOIN_MIN_ABSOLUTE &&
      averageHourlyRate > 0 &&
      joinsLastHour >= averageHourlyRate * UNUSUAL_JOIN_RATE_MULTIPLIER);

  return {
    totalParticipants,
    checkedInCount: Number(row.checked_in_count),
    notifyOptIn: {
      none: Number(row.notify_none),
      email: Number(row.notify_email),
      phone: Number(row.notify_phone),
    },
    newLast24h: Number(row.new_last_24h),
    newLast7d: Number(row.new_last_7d),
    unusualJoinActivity,
  };
}

// What a leaver had posted, agreed to and voted on, so each channel's readers can be told what changed.
// Room and Verified chat posts are listed apart, to be announced only to their own readers.
export interface LeaveImpact {
  authoredPostIds: string[];
  authoredRoomPostIds: string[];
  authoredVerifiedPostIds: string[];
  agreedPostIds: string[];
  votedPollIds: string[];
  wasCheckedIn: boolean;
}

export class OrganizerCannotLeaveError extends Error {
  constructor() {
    super('the current organizer cannot leave: their member row owns the organizer credential');
    this.name = 'OrganizerCannotLeaveError';
  }
}

// Leaving deletes the member row and all that hangs on it (posts, agreements), their votes, commitments
// and other answers, their nominations and every session, in one transaction. Refused while the group is
// frozen or held, and for the sitting organizer. An operator's removal makes a new group key due at once.
export async function leaveInitiative(
  pool: Pool,
  participantId: string,
  km: TrustKeyManager,
  opts: { refuseWhileClosing?: boolean; refuseIfGone?: boolean; renewGroupKeyNow?: boolean } = {},
): Promise<LeaveImpact> {
  const client = await pool.connect();
  try {
    await client.query('begin');

    const frozenRow = await client.query<{ blocked: boolean; closing: boolean }>(
      `select (frozen or legal_hold) as blocked, (close_requested_at is not null or status = 'closing') as closing
         from initiatives
       where id = (select initiative_id from participants where id = $1) for update`,
      [participantId],
    );
    if (opts.refuseIfGone && !frozenRow.rows[0]) {
      await client.query('rollback');
      throw new ParticipantGoneError();
    }
    if (frozenRow.rows[0]?.blocked) {
      await client.query('rollback');
      throw new InitiativeFrozenError();
    }
    if (opts.refuseWhileClosing && frozenRow.rows[0]?.closing) {
      await client.query('rollback');
      throw new InitiativeClosingError();
    }

    const standing = await client.query<{ is_organizer: boolean }>(
      'select is_organizer from participants where id = $1 for update',
      [participantId],
    );
    if (standing.rows[0]?.is_organizer) {
      await client.query('rollback');
      throw new OrganizerCannotLeaveError();
    }

    const authored = await client.query<{ id: string; audience: string }>(
      'select id, audience from posts where author_participant_id = $1',
      [participantId],
    );
    const authoredPostIds = authored.rows.filter((r) => r.audience === 'all').map((r) => r.id);
    const authoredRoomPostIds = authored.rows.filter((r) => r.audience === 'leads').map((r) => r.id);
    const authoredVerifiedPostIds = authored.rows.filter((r) => r.audience === 'verified').map((r) => r.id);
    const authoredSet = new Set(authored.rows.map((r) => r.id));

    const agreed = await client.query<{ post_id: string }>(
      'select post_id from post_agreements where participant_id = $1',
      [participantId],
    );

    const self = await client.query<{ checked_in_at: Date | null }>(
      'select checked_in_at from participants where id = $1',
      [participantId],
    );
    const legacyCheckedIn = Boolean(self.rows[0]?.checked_in_at);

    await deleteTrustForMember(client, km, participantId);
    const deletedAnswers = await deleteAnswersForMember(client, km, participantId);
    const wasCheckedIn = legacyCheckedIn || deletedAnswers.checkedIn;
    const votedPollIds = [...new Set(deletedAnswers.pollIds)];
    const agreedPostIds = [...new Set([...agreed.rows.map((r) => r.post_id), ...deletedAnswers.agreedPostIds])].filter((id) => !authoredSet.has(id));
    const removed = await client.query<{ initiative_id: string }>(
      'delete from participants where id = $1 returning initiative_id',
      [participantId],
    );
    if (opts.refuseIfGone && !removed.rowCount) {
      await client.query('rollback');
      throw new ParticipantGoneError();
    }
    if (opts.renewGroupKeyNow && removed.rows[0]) {
      await client.query(
        `update group_key_epochs set renew_due_at = least(coalesce(renew_due_at, 'infinity'::timestamptz), now())
          where initiative_id = $1 and epoch = (select max(epoch) from group_key_epochs where initiative_id = $1)`,
        [removed.rows[0].initiative_id],
      );
    }

    await client.query(`delete from refresh_tokens where subject_type = 'participant' and subject_id = $1`, [
      participantId,
    ]);

    await client.query('commit');
    return { authoredPostIds, authoredRoomPostIds, authoredVerifiedPostIds, agreedPostIds, votedPollIds, wasCheckedIn };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// For the organizers' moderation: only the handles of members whose posting is switched off, and the
// check-in count. No names, no join times, and nothing about any other member.
export async function leadModerationContext(
  client: Queryable,
  initiativeId: string,
): Promise<{ mutedHandles: string[]; checkedInCount: number }> {
  const { rows } = await client.query<{ handle: string | null; checked_in_count: string }>(
    `select
       (select coalesce(array_agg(handle), '{}') from participants
          where initiative_id = $1 and not can_post) as handles,
       (select count(*) from participants
          where initiative_id = $1 and checked_in_at is not null)
         + (select count(*) from strike_checkins where initiative_id = $1) as checked_in_count`,
    [initiativeId],
  );
  const row = rows[0] as unknown as { handles: string[] | null; checked_in_count: string } | undefined;
  return {
    mutedHandles: row?.handles ?? [],
    checkedInCount: Number(row?.checked_in_count ?? 0),
  };
}

export const READ_CHANNELS = ['feed', 'room', 'support', 'reportThreads', 'team', 'verified'] as const;
export type ReadChannel = (typeof READ_CHANNELS)[number];
export async function dismissIdentityNotice(db: Queryable, participantId: string): Promise<string | null> {
  const { rows } = await db.query<{ at: Date }>(
    'update participants set identity_notice_dismissed_at = now() where id = $1 returning identity_notice_dismissed_at as at',
    [participantId],
  );
  return rows[0] ? rows[0].at.toISOString() : null;
}

export type ReadMarkers = Record<ReadChannel, string | null>;

const RETIRED_SECTION_MARKER = null;

const NO_MARKERS: ReadMarkers = { feed: null, room: null, support: null, reportThreads: null, team: null, verified: null };

function wireMarkers(m: Markers | null): ReadMarkers {
  if (!m) return NO_MARKERS;
  return {
    feed: wireTime(m.feed),
    room: wireTime(m.room),
    support: wireTime(m.support),
    reportThreads: RETIRED_SECTION_MARKER,
    team: wireTime(m.team),
    verified: wireTime(m.verified),
  };
}

// A member's read markers: one time per chat, held for that member as one value encrypted with the group's
// content key, read and moved for that member alone. They only move forward.
export async function readMarkersFor(db: Queryable, participantId: string, km: MarkerKeys): Promise<ReadMarkers> {
  return wireMarkers((await readMarkerState(db, km, participantId))?.markers ?? null);
}

export async function advanceReadMarkers(
  db: Queryable,
  participantId: string,
  at: Partial<Record<ReadChannel, string>>,
  km: MarkerKeys,
): Promise<ReadMarkers> {
  return wireMarkers(await moveMarkers(db, km, participantId, {
    ...(at.feed !== undefined ? { feed: at.feed } : {}),
    ...(at.room !== undefined ? { room: at.room } : {}),
    ...(at.support !== undefined ? { support: at.support } : {}),
    ...(at.team !== undefined ? { team: at.team } : {}),
    ...(at.verified !== undefined ? { verified: at.verified } : {}),
  }));
}

export interface UnreadCounts {
  feed: number;
  room: number;
  support: number;
  reportThreads: number;
  team: number;
  verified: number;
}

// Unread counts per chat, against the member's own markers, leaving out their own and withheld posts. The
// room counts only for the organizers and the Verified chat only for its readers.
// Records when someone on the organizing team opened a member's conversation, for them alone.
export async function markTeamThreadRead(db: Queryable, initiativeId: string, leadId: string, memberId: string, km: AnswerKeyManager): Promise<void> {
  const { rows } = await db.query<{ legacy: boolean }>(
    'select exists (select 1 from team_messages where initiative_id = $1 and member_id = $2) as legacy',
    [initiativeId, memberId],
  );
  if (rows[0]?.legacy) {
    await db.query(
      `insert into team_thread_reads (initiative_id, lead_id, member_id, read_at) values ($1, $2, $3, now())
       on conflict (lead_id, member_id) do update set read_at = excluded.read_at`,
      [initiativeId, leadId, memberId],
    );
    return;
  }
  const link = await teamThreadLink(db, km, memberId);
  if (!link) return;
  await db.query(
    `insert into team_thread_reads (initiative_id, lead_id, member_link, read_at) values ($1, $2, $3, now())
     on conflict (lead_id, member_link) do update set read_at = excluded.read_at`,
    [initiativeId, leadId, link],
  );
}

export async function unreadCountsFor(
  db: Queryable,
  initiativeId: string,
  participantId: string,
  opts: { isLead: boolean; isMainOrganizer: boolean; readsVerified?: boolean },
  km: AnswerKeyManager & MarkerKeys,
): Promise<UnreadCounts> {
  const markers = (await readMarkerState(db, km, participantId))?.markers;
  const threadLinks = await unreadThreadLinks(db, km, participantId);
  const unreadSince = (col: string) => `p.created_at >= coalesce(me.${col}, to_timestamp(0)) + interval '1 millisecond'`;

  const notMine = `not (
    p.author_participant_id is not distinct from $2::uuid
    or p.actor_participant_id is not distinct from $2::uuid
    or ($4 and p.author_type = 'organizer' and p.author_participant_id is null and not p.actor_recorded)
  )`;
  const { rows } = await db.query<{ feed: string; room: string; support: string; report_threads: string; team: string; verified: string }>(
    `with me as (select $8::timestamptz as read_feed_at, $9::timestamptz as read_room_at, $10::timestamptz as read_support_at,
                        $11::timestamptz as read_team_at, $12::timestamptz as read_verified_at)
     select
       (select count(*) from posts p, me
          where p.initiative_id = $1 and p.audience = 'all'
            and p.withheld_at is null
            and ${unreadSince('read_feed_at')}
            and ${notMine}) as feed,
       (select case when $3 then (
          select count(*) from posts p, me
            where p.initiative_id = $1 and p.audience = 'leads'
              and p.withheld_at is null
              and ${unreadSince('read_room_at')}
              and ${notMine}
        ) else 0 end) as room,
       (select case when $5 then (
          select count(*) from posts p, me
            where p.initiative_id = $1 and p.audience = 'verified'
              and p.withheld_at is null
              and ${unreadSince('read_verified_at')}
              and ${notMine}
        ) else 0 end) as verified,
       (select count(*) from support_messages m
          join support_conversations c on c.handle = m.handle
          cross join me
          where c.initiative_id = $1
            and m.sender_role = 'admin'
            and m.created_at >= coalesce(me.read_support_at, to_timestamp(0)) + interval '1 millisecond'
            and c.kind = 'member'
            and (c.author_participant_id = $2 or c.author_link = any($6::text[])
                 or ($4 and c.owner_role = 'organizer' and c.author_participant_id is null and c.author_link is null))
        ) as support,
       (select count(*) from support_messages m
          join support_conversations c on c.handle = m.handle
          where c.initiative_id = $1
            and m.sender_role = 'admin'
            and m.created_at >= coalesce(c.member_read_at, to_timestamp(0)) + interval '1 millisecond'
            and c.kind in ('report', 'takedown')
            and (c.author_participant_id = $2 or c.author_link = any($6::text[])
                 or ($4 and c.owner_role = 'organizer' and c.author_participant_id is null and c.author_link is null))
        ) as report_threads,
       (select case when $3 then (
          select count(*) from (
            select distinct on (thread) thread, member_id, member_link, at, from_member from (
              select coalesce(t.member_id::text, t.member_link) as thread, t.member_id, t.member_link, t.created_at as at,
                     (t.author_id is null or t.author_id is not distinct from t.member_id) as from_member, t.id
                from team_messages t where t.initiative_id = $1
              union all
              select coalesce(t.member_id::text, t.member_link), t.member_id, t.member_link, t.answered_at as at, true as from_member, t.id
                from team_messages t where t.initiative_id = $1 and t.answered_at is not null
            ) activity
             order by thread, at desc, from_member desc, id desc
          ) last
          left join team_thread_reads r on r.lead_id = $2 and (r.member_id = last.member_id or r.member_link = last.member_link)
          where last.from_member and (r.read_at is null or last.at > r.read_at)
        ) else (
          select count(*) from team_messages t, me
           where t.initiative_id = $1 and (t.member_id = $2 or t.member_link = $7)
             and t.author_id is not null and t.author_id is distinct from $2
             and t.created_at >= coalesce(me.read_team_at, to_timestamp(0)) + interval '1 millisecond'
        ) end) as team`,
    [
      initiativeId, participantId, opts.isLead, opts.isMainOrganizer, opts.readsVerified === true, threadLinks, await teamThreadLink(db, km, participantId),
      markers?.feed ?? null, markers?.room ?? null, markers?.support ?? null, markers?.team ?? null, markers?.verified ?? null,
    ],
  );
  const row = rows[0];
  return {
    feed: Number(row?.feed ?? 0),
    room: Number(row?.room ?? 0),
    verified: Number(row?.verified ?? 0),
    support: Number(row?.support ?? 0),
    reportThreads: Number(row?.report_threads ?? 0),
    team: Number(row?.team ?? 0),
  };
}
