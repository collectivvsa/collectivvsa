// The organizer's sign-in credential, separate from their member row. It holds an argon2id hash of a value
// derived from the organizer key, the organizer's private key locked by that key and by a recovery code,
// and their signup attestations and policy acceptances, encrypted with the group's content key.
import type { Pool, PoolClient } from 'pg';
import { AttestationUnreadableError } from '../participants/repository.js';
import { verifyPasswordOrDummy } from './passwordVerify.js';

// Asked inside a write's own transaction: is this still the group's live organizer credential at the
// token's generation? A share lock holds the answer until the write commits.
export async function organizerCredentialStillLive(
  client: Pool | PoolClient,
  auth: { subjectId: string; role: string; initiativeId: string; gen: number } | undefined,
  initiativeId: string,
): Promise<boolean> {
  if (!auth || auth.role !== 'organizer' || auth.initiativeId !== initiativeId) return false;
  const { rows } = await client.query<{ id: string }>(
    `select id from organizer_credentials
      where id = $1 and initiative_id = $2 and revoked_at is null and auth_generation = $3
      for share`,
    [auth.subjectId, initiativeId, auth.gen],
  );
  return rows.length > 0;
}

export async function findOrganizerKeys(
  client: Pool | PoolClient,
  credentialId: string,
): Promise<{ publicKey: string; privateKeyByKey: string } | null> {
  const { rows } = await client.query<{ public_key: string | null; private_key_by_key: string | null }>(
    `select p.public_key, oc.private_key_by_key
       from organizer_credentials oc
       join participants p on p.id = oc.participant_id
      where oc.id = $1 and oc.key_scheme = 'derived'`,
    [credentialId],
  );
  const row = rows[0];
  return row?.public_key && row.private_key_by_key ? { publicKey: row.public_key, privateKeyByKey: row.private_key_by_key } : null;
}

export async function organizerRecoverySelectorTaken(client: Pool | PoolClient, selector: string): Promise<boolean> {
  const { rowCount } = await client.query(
    'select 1 from organizer_credentials where recovery_selector = $1 or spent_recovery_selector = $1',
    [selector],
  );
  return (rowCount ?? 0) > 0;
}

// Creates the credential for a new group, always from values the browser made, so the server never sees
// the organizer key itself.
export async function insertOrganizerCredential(
  client: Pool | PoolClient,
  params: {
    initiativeId: string;
    keyHash: string;
    participantId: string;
    assentAt?: Date | null;
    policyVersion?: string | null;
    policyTextSha256?: string | null;
    policyTextLanguage?: string | null;
    recovery?: { selector: string; verifierHash: string } | null;
    lockedKeys: { byKey: string; byRecovery: string };
  },
  km?: { wrapDek(dekRef: string, plaintext: string): Promise<Buffer> },
): Promise<string> {
  let signupMetaEnc: Buffer | null = null;
  if (km) {
    const { rows: dekRows } = await client.query<{ content_dek_ref: string }>(
      'select content_dek_ref from initiatives where id = $1',
      [params.initiativeId],
    );
    const contentDekRef = dekRows[0]?.content_dek_ref;
    if (contentDekRef) {
      const assentIso = params.assentAt ? params.assentAt.toISOString() : null;
      signupMetaEnc = await km.wrapDek(
        contentDekRef,
        JSON.stringify({
          ageAttestedAt: assentIso,
          usAttestedAt: assentIso,
          termsVersion: params.policyVersion ?? null,
          termsSha256: params.policyTextSha256 ?? null,
          termsLanguage: params.policyTextLanguage ?? null,
          termsAcceptedAt: assentIso,
        }),
      );
    }
  }
  const { rows } = await client.query<{ id: string }>(
    `insert into organizer_credentials
       (initiative_id, key_hash, signup_meta_enc, participant_id, recovery_selector, recovery_verifier_hash,
        key_scheme, private_key_by_key, private_key_by_recovery)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     returning id`,
    [
      params.initiativeId,
      params.keyHash,
      signupMetaEnc,
      params.participantId,
      params.recovery?.selector ?? null,
      params.recovery?.verifierHash ?? null,
      'derived',
      params.lockedKeys.byKey,
      params.lockedKeys.byRecovery,
    ],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('Failed to insert organizer credential');
  }
  return row.id;
}

export interface OrganizerSignupMeta {
  ageAttestedAt?: string | null;
  usAttestedAt?: string | null;
  termsVersion?: string | null;
  termsSha256?: string | null;
  termsLanguage?: string | null;
  termsAcceptedAt?: string | null;
  priorAcceptances?: Array<{
    version: string | null;
    acceptedAt: string | null;
    sha256?: string | null;
    language?: string | null;
  }>;
}

interface CredentialMetaRow {
  signup_meta_enc: Buffer | null;
  content_dek_ref: string;
}

async function readCredentialMeta(
  client: Pool | PoolClient,
  credentialId: string,
  km: { unwrapDek(dekRef: string, ciphertext: Buffer): Promise<string> },
): Promise<{ meta: OrganizerSignupMeta; contentDekRef: string; unreadable: boolean } | null> {
  const { rows } = await client.query<CredentialMetaRow>(
    `select oc.signup_meta_enc, i.content_dek_ref
       from organizer_credentials oc
       join initiatives i on i.id = oc.initiative_id
      where oc.id = $1 and oc.revoked_at is null`,
    [credentialId],
  );
  const row = rows[0];
  if (!row) return null;
  if (!row.signup_meta_enc) return { meta: {}, contentDekRef: row.content_dek_ref, unreadable: false };
  try {
    return {
      meta: JSON.parse(await km.unwrapDek(row.content_dek_ref, row.signup_meta_enc)) as OrganizerSignupMeta,
      contentDekRef: row.content_dek_ref,
      unreadable: false,
    };
  } catch {
    return { meta: {}, contentDekRef: row.content_dek_ref, unreadable: true };
  }
}

export async function acceptedOrganizerPolicyVersion(
  client: Pool | PoolClient,
  credentialId: string,
  km: { unwrapDek(dekRef: string, ciphertext: Buffer): Promise<string> },
): Promise<string | null> {
  return (await readCredentialMeta(client, credentialId, km))?.meta.termsVersion ?? null;
}

// Records a policy acceptance and keeps the earlier ones. A record that cannot be decrypted is refused,
// never overwritten.
export async function recordOrganizerPolicyAcceptance(
  client: Pool | PoolClient,
  credentialId: string,
  version: string,
  textSha256: string,
  language: string,
  km: {
    unwrapDek(dekRef: string, ciphertext: Buffer): Promise<string>;
    wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  },
): Promise<{ changed: boolean }> {
  const { rows: locked } = await client.query<{ id: string }>(
    'select id from organizer_credentials where id = $1 and revoked_at is null for update',
    [credentialId],
  );
  if (locked.length === 0) return { changed: false };

  const found = await readCredentialMeta(client, credentialId, km);
  if (!found) return { changed: false };
  const { meta, contentDekRef, unreadable } = found;
  if (unreadable) throw new AttestationUnreadableError();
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
  const updated: OrganizerSignupMeta = {
    ...meta,
    termsVersion: version,
    termsSha256: textSha256,
    termsLanguage: language,
    termsAcceptedAt: new Date().toISOString(),
    priorAcceptances: prior,
  };
  await client.query('update organizer_credentials set signup_meta_enc = $2 where id = $1', [
    credentialId,
    await km.wrapDek(contentDekRef, JSON.stringify(updated)),
  ]);
  return { changed: true };
}

export interface ActiveOrganizerCredential {
  authGeneration: number;
  id: string;
  initiativeId: string;
  keyHash: string;
  keyScheme: 'raw' | 'derived';
}

export type OrganizerKeyScheme = 'raw' | 'derived';

export async function findActiveOrganizerCredentials(
  pool: Pool,
  initiativeId: string,
): Promise<ActiveOrganizerCredential[]> {
  const { rows } = await pool.query<{
    id: string;
    initiative_id: string;
    key_hash: string;
    auth_generation: number;
    key_scheme: OrganizerKeyScheme;
  }>(
    `select id, initiative_id, key_hash, auth_generation, key_scheme from organizer_credentials
     where initiative_id = $1 and revoked_at is null`,
    [initiativeId],
  );
  return rows.map((row) => ({
    id: row.id,
    initiativeId: row.initiative_id,
    keyHash: row.key_hash,
    keyScheme: row.key_scheme,
    authGeneration: row.auth_generation,
  }));
}

// Checks the organizer key's sign-in value against the group's live credentials, with a dummy argon2 check
// when there are none, and returns the generation that was proved.
export async function verifyOrganizerKey(
  pool: Pool,
  initiativeId: string,
  key: string,
): Promise<{ credentialId: string; authGeneration: number } | null> {
  const candidates = (await findActiveOrganizerCredentials(pool, initiativeId)).filter((c) => c.keyScheme === 'derived');

  if (candidates.length === 0) {
    await verifyPasswordOrDummy(null, key);
    return null;
  }

  for (const candidate of candidates) {
    if (await verifyPasswordOrDummy(candidate.keyHash, key)) {
      return { credentialId: candidate.id, authGeneration: candidate.authGeneration };
    }
  }

  return null;
}

export async function findActiveCredentialIdForContactReset(
  pool: Pool,
  initiativeId: string,
): Promise<string | null> {
  const candidates = await findActiveOrganizerCredentials(pool, initiativeId);
  return candidates[0]?.id ?? null;
}

export async function organizerRecoveryCodeState(
  pool: Pool,
  credentialId: string,
): Promise<{ hasRecoveryCode: boolean; acknowledged: boolean } | null> {
  const { rows } = await pool.query<{ has_code: boolean; acknowledged: boolean }>(
    `select (recovery_selector is not null) as has_code, recovery_code_acknowledged as acknowledged
       from organizer_credentials where id = $1 and revoked_at is null`,
    [credentialId],
  );
  const row = rows[0];
  return row ? { hasRecoveryCode: row.has_code, acknowledged: row.acknowledged } : null;
}

export async function acknowledgeOrganizerRecoveryCode(client: Pool | PoolClient, credentialId: string): Promise<void> {
  await client.query(
    'update organizer_credentials set recovery_code_acknowledged = true where id = $1 and revoked_at is null',
    [credentialId],
  );
}

// Forgets a spent recovery code at the first sign-in with the new key, and only if the credential is
// unchanged since that sign-in proved it.
export async function clearSpentRecoveryCode(
  pool: Pool | PoolClient,
  credentialId: string,
  provedGeneration: number,
): Promise<void> {
  await pool.query(
    `update organizer_credentials
        set spent_recovery_selector = null,
            spent_recovery_verifier_hash = null,
            spent_recovery_at = null
      where id = $1 and spent_recovery_selector is not null and auth_generation = $2`,
    [credentialId, provedGeneration],
  );
}

export async function liveCredentialScheme(client: Pool | PoolClient, credentialId: string): Promise<OrganizerKeyScheme | null> {
  const { rows } = await client.query<{ key_scheme: OrganizerKeyScheme }>(
    'select key_scheme from organizer_credentials where id = $1 and revoked_at is null',
    [credentialId],
  );
  return rows[0]?.key_scheme ?? null;
}

export async function findOrganizerRecoveryKeys(
  client: Pool | PoolClient,
  selector: string,
): Promise<{ credentialId: string; initiativeId: string; verifierHash: string; publicKey: string; privateKeyByRecovery: string } | null> {
  const { rows } = await client.query<{
    id: string;
    initiative_id: string;
    recovery_verifier_hash: string | null;
    public_key: string | null;
    private_key_by_recovery: string | null;
  }>(
    `select oc.id, oc.initiative_id, oc.recovery_verifier_hash, p.public_key, oc.private_key_by_recovery
       from organizer_credentials oc
       join participants p on p.id = oc.participant_id
      where oc.recovery_selector = $1 and oc.revoked_at is null and oc.key_scheme = 'derived'`,
    [selector],
  );
  const row = rows[0];
  if (!row?.recovery_verifier_hash || !row.public_key || !row.private_key_by_recovery) return null;
  return {
    credentialId: row.id,
    initiativeId: row.initiative_id,
    verifierHash: row.recovery_verifier_hash,
    publicKey: row.public_key,
    privateKeyByRecovery: row.private_key_by_recovery,
  };
}

export async function findOrganizerRedeemedBySpentSelector(
  client: Pool | PoolClient,
  selector: string,
  windowMs: number,
): Promise<{ credentialId: string; initiativeId: string; spentVerifierHash: string; keyHash: string; recoverySelector: string | null } | null> {
  const { rows } = await client.query<{
    id: string;
    initiative_id: string;
    spent_recovery_verifier_hash: string | null;
    key_hash: string;
    recovery_selector: string | null;
  }>(
    `select id, initiative_id, spent_recovery_verifier_hash, key_hash, recovery_selector
       from organizer_credentials
      where spent_recovery_selector = $1 and revoked_at is null and key_scheme = 'derived'
        and spent_recovery_at > now() - ($2::bigint * interval '1 millisecond')
      limit 1`,
    [selector, windowMs],
  );
  const row = rows[0];
  if (!row?.spent_recovery_verifier_hash) return null;
  return {
    credentialId: row.id,
    initiativeId: row.initiative_id,
    spentVerifierHash: row.spent_recovery_verifier_hash,
    keyHash: row.key_hash,
    recoverySelector: row.recovery_selector,
  };
}

// Spends a recovery code for a new organizer key and code, keeping the organizer's own private key. Bound
// to the presented code, so it works once, and the generation moves, so older sessions are refused.
export async function redeemOrganizerCodeKeepingKey(
  client: PoolClient,
  credentialId: string,
  next: {
    presentedSelector: string;
    keyHash: string;
    privateKeyByKey: string;
    recoverySelector: string;
    recoveryVerifierHash: string;
    privateKeyByRecovery: string;
  },
): Promise<{ initiativeId: string } | null> {
  const { rows } = await client.query<{ initiative_id: string }>(
    `update organizer_credentials
        set key_hash = $2,
            private_key_by_key = $3,
            recovery_selector = $4,
            recovery_verifier_hash = $5,
            private_key_by_recovery = $6,
            recovery_code_acknowledged = false,
            auth_generation = auth_generation + 1,
            spent_recovery_selector = recovery_selector,
            spent_recovery_verifier_hash = recovery_verifier_hash,
            spent_recovery_at = now()
      where id = $1 and revoked_at is null and key_scheme = 'derived' and recovery_selector = $7
      returning initiative_id`,
    [
      credentialId,
      next.keyHash,
      next.privateKeyByKey,
      next.recoverySelector,
      next.recoveryVerifierHash,
      next.privateKeyByRecovery,
      next.presentedSelector,
    ],
  );
  return rows[0] ? { initiativeId: rows[0].initiative_id } : null;
}

// The emailed reset: a new organizer key and a new key pair. The member row drops its copies of the old
// private key, and the generations of both the credential and the member row move, so all older sessions
// are refused.
export async function resetOrganizerWithNewKeys(
  client: PoolClient,
  credentialId: string,
  keys: {
    keyHash: string;
    publicKey: string;
    privateKeyByKey: string;
    recoverySelector: string;
    recoveryVerifierHash: string;
    privateKeyByRecovery: string;
  },
  provedGeneration: number,
): Promise<{ initiativeId: string; participantId: string } | null> {
  const { rows } = await client.query<{ initiative_id: string; participant_id: string }>(
    `with moved as (
       update organizer_credentials
          set key_hash = $2,
              key_scheme = 'derived',
              private_key_by_key = $3,
              recovery_selector = $4,
              recovery_verifier_hash = $5,
              private_key_by_recovery = $6,
              recovery_code_acknowledged = false,
              auth_generation = auth_generation + 1,
              spent_recovery_selector = null,
              spent_recovery_verifier_hash = null,
              spent_recovery_at = null
        where id = $1 and revoked_at is null and auth_generation = $7
        returning participant_id, initiative_id
     )
     update participants p
        set public_key = $8, private_key_by_password = null, private_key_by_recovery = null,
            auth_generation = p.auth_generation + 1,
            recovery_selector = case when p.private_key_by_recovery is not null then null else p.recovery_selector end,
            recovery_verifier_hash = case when p.private_key_by_recovery is not null then null else p.recovery_verifier_hash end,
            recovery_code_acknowledged = case when p.private_key_by_recovery is not null then false else p.recovery_code_acknowledged end
       from moved
      where p.id = moved.participant_id
     returning moved.initiative_id, p.id as participant_id`,
    [
      credentialId,
      keys.keyHash,
      keys.privateKeyByKey,
      keys.recoverySelector,
      keys.recoveryVerifierHash,
      keys.privateKeyByRecovery,
      provedGeneration,
      keys.publicKey,
    ],
  );
  return rows[0] ? { initiativeId: rows[0].initiative_id, participantId: rows[0].participant_id } : null;
}

// A new recovery code from Settings, written only for the session's own current credential.
export async function setOrganizerRecoveryCodeWithKey(
  client: Pool | PoolClient,
  credentialId: string,
  code: { selector: string; verifierHash: string; privateKeyByRecovery: string },
  sessionGeneration: number,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `update organizer_credentials
        set recovery_selector = $2, recovery_verifier_hash = $3, private_key_by_recovery = $4,
            recovery_code_acknowledged = false
      where id = $1 and auth_generation = $5 and revoked_at is null and key_scheme = 'derived'`,
    [credentialId, code.selector, code.verifierHash, code.privateKeyByRecovery, sessionGeneration],
  );
  return (rowCount ?? 0) > 0;
}
