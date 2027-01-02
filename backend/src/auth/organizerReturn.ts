// A former organizer with no member login rejoining with their retired key. The key opens a request, never
// a session: after a wait (3 days with a work or personal email proof, 7 with the key alone) that the
// organizers can stop, their next sign-in moves their chosen password onto their member row.
import type { Pool, PoolClient } from 'pg';
import argon2 from 'argon2';
import { verifyPasswordOrDummy } from './passwordVerify.js';
import { generateRecoveryRequestToken, parseRecoveryRequestToken } from './recoveryRequests.js';
import { decryptUsername, storedNameHash, usernameHashOf, type NameKey, type UsernameDecryptor } from '../participants/username.js';
import { updateParticipantUsername, UsernameTakenError } from '../participants/repository.js';
import type { ParticipantKeyManager } from '../participants/repository.js';
import { findInitiativeById, type InitiativeKeyManager } from '../initiatives/repository.js';

import { openPasswordHash, sealPasswordHash } from './passwordAtRest.js';
import { keepPendingSecondHalf, promotePendingSecondHalf } from '../secondKeys/repository.js';
type Queryable = Pool | PoolClient;

// A proof must arrive within an hour. A request never completed lapses 30 days after its wait ends, and
// the closing process clears what it held.
export const RETURN_WAIT_VERIFIED_DAYS = 3;
export const RETURN_WAIT_KEY_ONLY_DAYS = 7;
export const RETURN_PROOF_WINDOW_MS = 60 * 60 * 1000;
export const RETURN_PENDING_EXPIRY_DAYS = 30;

export function pendingReturnStillLive(alias: string): string {
  return `${alias}.eligible_at + interval '${RETURN_PENDING_EXPIRY_DAYS} days' > now()`;
}

export function returnShownStatus(alias: string): string {
  return `(case
      when ${alias}.status = 'awaiting_proof' and ${alias}.proof_expires_at <= now() then 'expired'
      when ${alias}.status = 'pending' and not (${pendingReturnStillLive(alias)}) then 'expired'
      when ${alias}.status = 'pending' and ${alias}.pending_password_hash is null then 'stopped'
      else ${alias}.status
    end)`;
}

// After three failed proofs or stops against one retired key, that key may not ask again.
export const RETURN_ATTEMPT_LIMIT = 3;
const RETIRED_CANDIDATES = 2;

export type ReturnMethod = 'work' | 'contact' | 'key';

export interface RetiredKeyMatch {
  credentialId: string;
  participantId: string;
  hasMemberLogin: boolean;
}

// Checks a key against the two most recently retired organizer credentials, always running two argon2
// checks, so timing does not show how many former organizers a group has.
export async function verifyRetiredOrganizerKey(
  db: Queryable,
  initiativeId: string,
  key: string,
): Promise<RetiredKeyMatch | null> {
  const { rows } = await db.query<{
    id: string;
    key_hash: string;
    participant_id: string;
    has_login: boolean;
    key_scheme: 'raw' | 'derived';
  }>(
    `select oc.id, oc.key_hash, oc.participant_id, (p.password_hash is not null) as has_login, oc.key_scheme
       from organizer_credentials oc
       join participants p on p.id = oc.participant_id
      where oc.initiative_id = $1
        and oc.revoked_at is not null
        and p.former_organizer_at is not null
        and not p.is_organizer
      order by oc.revoked_at desc
      limit ${RETIRED_CANDIDATES}`,
    [initiativeId],
  );
  let match: RetiredKeyMatch | null = null;
  for (let i = 0; i < RETIRED_CANDIDATES; i += 1) {
    const row = rows[i];
    const ok = await verifyPasswordOrDummy(row && row.key_scheme === 'derived' ? row.key_hash : null, key);
    if (ok && row && !match) {
      match = { credentialId: row.id, participantId: row.participant_id, hasMemberLogin: row.has_login };
    }
  }
  return match;
}

// Reads the returner's private key as locked under a retired credential, and its public half.
export async function findRetiredOrganizerKeys(
  db: Queryable,
  credentialId: string,
): Promise<{ publicKey: string; privateKeyByKey: string } | null> {
  const { rows } = await db.query<{ public_key: string | null; private_key_by_key: string | null }>(
    `select p.public_key, oc.private_key_by_key
       from organizer_credentials oc join participants p on p.id = oc.participant_id
      where oc.id = $1 and oc.revoked_at is not null and oc.key_scheme = 'derived'`,
    [credentialId],
  );
  const row = rows[0];
  return row?.public_key && row.private_key_by_key ? { publicKey: row.public_key, privateKeyByKey: row.private_key_by_key } : null;
}

// Expires lapsed requests and clears their password, key and link. Under a legal hold or freeze only those
// are cleared. The closing process also runs it on its regular sweep.
export async function settleLapsedReturnRequests(db: Queryable, initiativeId: string | null): Promise<number> {
  const { rows } = await db.query<{ settled: number }>(
    'select cva_settle_lapsed_return_requests($1::int, $2::text) as settled',
    [RETURN_PENDING_EXPIRY_DAYS, initiativeId],
  );
  return rows[0]?.settled ?? 0;
}

export async function sweepLapsedReturnRequests(db: Queryable): Promise<number> {
  return settleLapsedReturnRequests(db, null);
}

async function failedAttempts(db: Queryable, credentialId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `select count(*)::text as n from organizer_returns r
      where r.credential_id = $1 and ${returnShownStatus('r')} in ('proof_failed', 'stopped')`,
    [credentialId],
  );
  return Number(rows[0]?.n ?? '0');
}

export interface ReturnRequestView {
  id: string;
  method: ReturnMethod;
  status: 'awaiting_proof' | 'pending';
  eligibleAt: string | null;
}

export interface ReturnStatus {
  memberLogin: boolean;
  username: string | null;
  hasName: boolean;
  nameSelf: string | null;
  nameHash: string | null;
  workProof: 'email_code' | 'sso_google' | 'sso_microsoft' | null;
  contactProof: boolean;
  attemptsLeft: number;
  request: ReturnRequestView | null;
  lastStopped: boolean;
  waits: { verifiedDays: number; keyOnlyDays: number };
}

interface ReturnSubject {
  initiative_id: string;
  username_enc: Buffer | null;
  username_self: Buffer | null;
  username_hash_enc: Buffer | null;
  has_name: boolean;
  has_digest: boolean;
  notify_email: boolean;
  content_dek_ref: string;
}

async function readSubject(db: Queryable, participantId: string): Promise<ReturnSubject | null> {
  const { rows } = await db.query<ReturnSubject>(
    `select p.initiative_id, p.username_enc, p.username_self, p.username_hash_enc, (p.username_enc is not null or p.username_hash_digest is not null) as has_name,
            (p.identity_digest is not null) as has_digest,
            coalesce(p.notify_email, false) as notify_email, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  return rows[0] ?? null;
}

// What the return screen offers the holder of a retired key: the possible proofs, attempts left and any
// open request.
export async function readReturnStatus(
  db: Queryable,
  match: RetiredKeyMatch,
  km: UsernameDecryptor & InitiativeKeyManager,
): Promise<ReturnStatus> {
  const subject = await readSubject(db, match.participantId);
  const username = subject ? await decryptUsername(km, subject.content_dek_ref, subject.username_enc) : null;
  const initiative = subject ? await findInitiativeById(db, subject.initiative_id, km) : null;
  const { rows: live } = await db.query<{
    id: string;
    method: ReturnMethod;
    status: 'awaiting_proof' | 'pending';
    eligible_at: Date | null;
  }>(
    `select r.id, r.method, r.status, r.eligible_at from organizer_returns r
      where r.participant_id = $1 and ${returnShownStatus('r')} in ('awaiting_proof', 'pending')`,
    [match.participantId],
  );
  const { rows: last } = await db.query<{ status: string }>(
    `select ${returnShownStatus('r')} as status from organizer_returns r
      where r.participant_id = $1 order by r.created_at desc limit 1`,
    [match.participantId],
  );
  const failures = await failedAttempts(db, match.credentialId);
  const row = live[0];
  return {
    memberLogin: match.hasMemberLogin,
    username,
    hasName: subject?.has_name ?? false,
    nameSelf: subject?.username_self ? await km.unwrapDek(subject.content_dek_ref, subject.username_self).catch(() => null) : null,
    nameHash: subject
      ? await storedNameHash(km, subject.content_dek_ref, subject.initiative_id, { usernameHashEnc: subject.username_hash_enc, usernameEnc: subject.username_enc })
      : null,
    workProof:
      subject?.has_digest && initiative && initiative.verificationMethod !== 'in_person' ? initiative.verificationMethod : null,
    contactProof: subject?.notify_email ?? false,
    attemptsLeft: Math.max(0, RETURN_ATTEMPT_LIMIT - failures),
    request: row
      ? {
          id: row.id,
          method: row.method,
          status: row.status,
          eligibleAt: row.eligible_at ? row.eligible_at.toISOString() : null,
        }
      : null,
    lastStopped: last[0]?.status === 'stopped',
    waits: { verifiedDays: RETURN_WAIT_VERIFIED_DAYS, keyOnlyDays: RETURN_WAIT_KEY_ONLY_DAYS },
  };
}

export type CreateReturnOutcome =
  | {
      ok: true;
      request: { id: string; method: ReturnMethod; status: 'awaiting_proof' | 'pending'; eligibleAt: Date | null };
      username: string | null;
      linkSelector: string | null;
    }
  | {
      ok: false;
      reason:
        | 'member_login_exists'
        | 'attempts_exhausted'
        | 'already_pending'
        | 'work_proof_unavailable'
        | 'contact_proof_unavailable'
        | 'username_required'
        | 'username_taken'
        | 'initiative_frozen'
        | 'not_a_former_organizer'
        | 'stale_salt';
    };

// Opens a request, refused under a legal hold or freeze, once the key has used up its attempts, or if the
// member row has a login. The chosen password is held only until the request ends, as an argon2id hash
// encrypted with the group's content key.
export async function createReturnRequest(
  pool: Pool,
  km: Pick<ParticipantKeyManager, 'wrapDek' | 'deriveDekSubkey' | 'unwrapDek'>,
  params: {
    match: RetiredKeyMatch;
    method: ReturnMethod;
    username: string | NameKey | null;
    usernameSelf?: string | null;
    passwordHash: string;
    pendingKey?: { salt: string; privateKeyByPassword: string | null; secondByPassword?: string } | null;
    expectedSalt?: (usernameHash: string) => string | Promise<string>;
  },
): Promise<CreateReturnOutcome> {
  const { match, method } = params;
  const link = method === 'contact' ? generateRecoveryRequestToken() : null;
  const linkVerifierHash = link ? await argon2.hash(link.verifier, { type: argon2.argon2id }) : null;

  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: home } = await client.query<{ initiative_id: string; held: boolean }>(
      `select p.initiative_id, (i.frozen or i.legal_hold) as held
         from participants p join initiatives i on i.id = p.initiative_id
        where p.id = $1
        for share of i`,
      [match.participantId],
    );
    if (home[0]?.held) {
      await client.query('rollback');
      return { ok: false, reason: 'initiative_frozen' };
    }
    if (home[0]) await settleLapsedReturnRequests(client, home[0].initiative_id);
    const { rows: seat } = await client.query<{
      initiative_id: string;
      has_login: boolean;
      former: boolean;
      is_organizer: boolean;
      username_enc: Buffer | null;
      username_hash_enc: Buffer | null;
      has_digest: boolean;
      notify_email: boolean;
      content_dek_ref: string;
    }>(
      `select p.initiative_id, (p.password_hash is not null) as has_login,
              (p.former_organizer_at is not null) as former, p.is_organizer, p.username_enc, p.username_hash_enc,
              (p.identity_digest is not null) as has_digest, coalesce(p.notify_email, false) as notify_email,
              i.content_dek_ref
         from participants p join initiatives i on i.id = p.initiative_id
        where p.id = $1
        for update of p`,
      [match.participantId],
    );
    const row = seat[0];
    const fail = async (reason: Extract<CreateReturnOutcome, { ok: false }>['reason']) => {
      await client.query('rollback');
      return { ok: false as const, reason };
    };
    if (!row || !row.former || row.is_organizer) return fail('not_a_former_organizer');
    if (row.has_login) return fail('member_login_exists');
    if ((await failedAttempts(client, match.credentialId)) >= RETURN_ATTEMPT_LIMIT) return fail('attempts_exhausted');

    const { rows: pending } = await client.query(
      `select 1 from organizer_returns r
        where r.participant_id = $1 and ${returnShownStatus('r')} = 'pending'`,
      [match.participantId],
    );
    if (pending.length > 0) return fail('already_pending');
    if (method === 'work' && !row.has_digest) return fail('work_proof_unavailable');
    if (method === 'contact' && !row.notify_email) return fail('contact_proof_unavailable');

    await client.query(
      `update organizer_returns
          set status = 'superseded', pending_password_hash = null, pending_password_salt = null, pending_private_key_by_password = null, link_selector = null, link_verifier_hash = null,
              link_token = null, decided_at = now()
        where participant_id = $1 and status = 'awaiting_proof'`,
      [match.participantId],
    );

    let nameHash = await storedNameHash(km, row.content_dek_ref, row.initiative_id, { usernameHashEnc: row.username_hash_enc, usernameEnc: row.username_enc });
    let setUsername = false;
    if (nameHash === null) {
      if (!params.username) return fail('username_required');
      const chosen: NameKey = typeof params.username === 'string' ? { username: params.username } : params.username;
      try {
        await updateParticipantUsername(client, match.participantId, chosen, km, 'usernameHash' in chosen ? (params.usernameSelf ?? null) : null);
      } catch (err) {
        if (err instanceof UsernameTakenError) {
          return fail('username_taken');
        }
        throw err;
      }
      nameHash = 'usernameHash' in chosen ? chosen.usernameHash : await usernameHashOf(row.initiative_id, chosen.username);
      setUsername = true;
    }
    if (params.pendingKey && params.expectedSalt && params.pendingKey.salt !== (await params.expectedSalt(nameHash))) {
      return fail('stale_salt');
    }

    const { rows: inserted } = await client.query<{
      id: string;
      status: 'awaiting_proof' | 'pending';
      eligible_at: Date | null;
    }>(
      `insert into organizer_returns
         (initiative_id, participant_id, credential_id, method, status, pending_password_hash, set_username,
          link_selector, link_verifier_hash, link_token, proof_expires_at, eligible_at,
          pending_password_salt, pending_private_key_by_password)
       values ($1, $2, $3, $4,
               case when $4 = 'key' then 'pending' else 'awaiting_proof' end,
               $5, $6, $7, $8, $9,
               case when $4 = 'key' then null else now() + ($10 || ' milliseconds')::interval end,
               case when $4 = 'key' then now() + ($11 || ' days')::interval else null end,
               $12, $13)
       returning id, status, eligible_at`,
      [
        row.initiative_id,
        match.participantId,
        match.credentialId,
        method,
        await sealPasswordHash(km, row.content_dek_ref, params.passwordHash),
        setUsername,
        link?.selector ?? null,
        linkVerifierHash,
        link?.token ?? null,
        String(RETURN_PROOF_WINDOW_MS),
        String(RETURN_WAIT_KEY_ONLY_DAYS),
        params.pendingKey?.salt ?? null,
        params.pendingKey?.privateKeyByPassword ?? null,
      ],
    );
    await keepPendingSecondHalf(client, match.participantId, params.pendingKey?.secondByPassword);
    await client.query('commit');
    const created = inserted[0]!;
    return {
      ok: true,
      request: { id: created.id, method, status: created.status, eligibleAt: created.eligible_at },
      username: (await decryptUsername(km, row.content_dek_ref, row.username_enc)) ?? (typeof params.username === 'string' ? params.username : null),
      linkSelector: link?.selector ?? null,
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function revertRequestUsername(client: PoolClient, participantId: string): Promise<void> {
  await client.query(
    `update participants p set username_enc = null, username_digest = null, username_hash_digest = null, username_hash_enc = null,
            username_sealed = null, username_self = null
      where p.id = $1 and p.password_hash is null and p.former_organizer_at is not null
        and not exists (
          select 1 from initiatives i where i.id = p.initiative_id and (i.frozen or i.legal_hold)
        )`,
    [participantId],
  );
}

export interface ReturnRequestRef {
  id: string;
  initiativeId: string;
  participantId: string;
  credentialId: string;
}

export async function findAwaitingWorkProof(db: Queryable, returnId: string): Promise<ReturnRequestRef | null> {
  const { rows } = await db.query<{ id: string; initiative_id: string; participant_id: string; credential_id: string }>(
    `select id, initiative_id, participant_id, credential_id from organizer_returns
      where id = $1 and status = 'awaiting_proof' and method = 'work' and proof_expires_at > now()`,
    [returnId],
  );
  const row = rows[0];
  return row
    ? { id: row.id, initiativeId: row.initiative_id, participantId: row.participant_id, credentialId: row.credential_id }
    : null;
}

export type ProofOutcome =
  | { outcome: 'pending'; initiativeId: string; eligibleAt: Date; username: string | null }
  | { outcome: 'mismatch'; attemptsLeft: number }
  | { outcome: 'gone' }
  | { outcome: 'frozen' };

async function requestInitiativeHeld(
  client: PoolClient,
  where: { returnId: string } | { linkSelector: string },
): Promise<boolean> {
  const byId = 'returnId' in where;
  const { rows } = await client.query<{ held: boolean }>(
    `select (i.frozen or i.legal_hold) as held
       from organizer_returns r join initiatives i on i.id = r.initiative_id
      where ${byId ? 'r.id = $1' : 'r.link_selector = $1'}
      for share of i`,
    [byId ? where.returnId : where.linkSelector],
  );
  return rows[0]?.held ?? false;
}

// A work identity proved by email code or a sign-in provider is compared with the former organizer's
// stored fingerprint only here. A match starts the 3-day wait, and a mismatch ends the request as a failed
// attempt.
export async function applyWorkProof(
  pool: Pool,
  km: UsernameDecryptor,
  returnId: string,
  provedDigest: string,
): Promise<ProofOutcome> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (await requestInitiativeHeld(client, { returnId })) {
      await client.query('rollback');
      return { outcome: 'frozen' };
    }
    const { rows } = await client.query<{
      initiative_id: string;
      participant_id: string;
      credential_id: string;
      matches: boolean;
      set_username: boolean;
    }>(
      `select r.initiative_id, r.participant_id, r.credential_id, r.set_username,
              (p.identity_digest is not null and p.identity_digest = $2) as matches
         from organizer_returns r join participants p on p.id = r.participant_id
        where r.id = $1 and r.status = 'awaiting_proof' and r.method = 'work' and r.proof_expires_at > now()
          and p.password_hash is null
        for update of r`,
      [returnId, provedDigest],
    );
    const row = rows[0];
    if (!row) {
      await client.query('rollback');
      return { outcome: 'gone' };
    }
    if (!row.matches) {
      await client.query(
        `update organizer_returns
            set status = 'proof_failed', pending_password_hash = null, pending_password_salt = null, pending_private_key_by_password = null, decided_at = now()
          where id = $1`,
        [returnId],
      );
      if (row.set_username) await revertRequestUsername(client, row.participant_id);
      const left = Math.max(0, RETURN_ATTEMPT_LIMIT - (await failedAttempts(client, row.credential_id)));
      await client.query('commit');
      return { outcome: 'mismatch', attemptsLeft: left };
    }
    const { rows: updated } = await client.query<{ eligible_at: Date }>(
      `update organizer_returns
          set status = 'pending', proof_expires_at = null,
              eligible_at = now() + ($2 || ' days')::interval
        where id = $1
        returning eligible_at`,
      [returnId, String(RETURN_WAIT_VERIFIED_DAYS)],
    );
    await client.query('commit');
    return {
      outcome: 'pending',
      initiativeId: row.initiative_id,
      eligibleAt: updated[0]!.eligible_at,
      username: await usernameOf(pool, row.participant_id, km),
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function usernameOf(db: Queryable, participantId: string, km: UsernameDecryptor): Promise<string | null> {
  const { rows } = await db.query<{ username_enc: Buffer | null; content_dek_ref: string }>(
    `select p.username_enc, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  return row ? decryptUsername(km, row.content_dek_ref, row.username_enc) : null;
}

// The personal-email proof: a link valid for an hour, used once, and checked against an argon2id hash.
export async function redeemReturnLink(
  pool: Pool,
  km: UsernameDecryptor,
  token: string,
): Promise<ProofOutcome> {
  const parsed = parseRecoveryRequestToken(token);
  if (!parsed) return { outcome: 'gone' };
  const client = await pool.connect();
  try {
    await client.query('begin');
    const held = await requestInitiativeHeld(client, { linkSelector: parsed.selector });
    const { rows } = await client.query<{
      id: string;
      initiative_id: string;
      participant_id: string;
      link_verifier_hash: string | null;
    }>(
      `select r.id, r.initiative_id, r.participant_id, r.link_verifier_hash
         from organizer_returns r join participants p on p.id = r.participant_id
        where r.link_selector = $1 and r.status = 'awaiting_proof' and r.method = 'contact'
          and r.proof_expires_at > now() and p.password_hash is null
        for update of r`,
      [parsed.selector],
    );
    const row = rows[0];
    const ok = await verifyPasswordOrDummy(row?.link_verifier_hash, parsed.verifier);
    if (!row || !ok) {
      await client.query('rollback');
      return { outcome: 'gone' };
    }
    if (held) {
      await client.query('rollback');
      return { outcome: 'frozen' };
    }
    const { rows: updated } = await client.query<{ eligible_at: Date }>(
      `update organizer_returns
          set status = 'pending', proof_expires_at = null, link_selector = null, link_verifier_hash = null,
              link_token = null, eligible_at = now() + ($2 || ' days')::interval
        where id = $1
        returning eligible_at`,
      [row.id, String(RETURN_WAIT_VERIFIED_DAYS)],
    );
    await client.query('commit');
    return {
      outcome: 'pending',
      initiativeId: row.initiative_id,
      eligibleAt: updated[0]!.eligible_at,
      username: await usernameOf(pool, row.participant_id, km),
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface PendingReturnForLeads {
  id: string;
  participantId: string;
  method: ReturnMethod;
  eligibleAt: Date;
  createdAt: Date;
}

// The returns whose wait is running, for the organizers.
export async function listPendingReturns(db: Queryable, initiativeId: string): Promise<PendingReturnForLeads[]> {
  const { rows } = await db.query<{
    id: string;
    participant_id: string;
    method: ReturnMethod;
    eligible_at: Date;
    created_at: Date;
  }>(
    `select r.id, r.participant_id, r.method, r.eligible_at, r.created_at
       from organizer_returns r join participants p on p.id = r.participant_id
      where r.initiative_id = $1 and ${returnShownStatus('r')} = 'pending'
        and p.password_hash is null
      order by r.created_at`,
    [initiativeId],
  );
  return rows.map((row) => ({
    id: row.id,
    participantId: row.participant_id,
    method: row.method,
    eligibleAt: row.eligible_at,
    createdAt: row.created_at,
  }));
}

// Stops a pending return and clears its password. Under a legal hold or freeze only its secrets are
// cleared, and the request then counts as stopped.
export async function stopReturn(
  pool: Pool,
  initiativeId: string,
  returnId: string,
  stoppedByParticipantId: string | null,
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (await requestInitiativeHeld(client, { returnId })) {
      const { rowCount } = await client.query(
        `update organizer_returns r
            set pending_password_hash = null, pending_password_salt = null, pending_private_key_by_password = null, link_selector = null, link_verifier_hash = null, link_token = null
          where r.id = $1 and r.initiative_id = $2 and ${returnShownStatus('r')} = 'pending'`,
        [returnId, initiativeId],
      );
      await client.query('commit');
      return (rowCount ?? 0) > 0;
    }
    const { rows } = await client.query<{ participant_id: string; set_username: boolean }>(
      `update organizer_returns
          set status = 'stopped', pending_password_hash = null, pending_password_salt = null, pending_private_key_by_password = null, link_selector = null, link_verifier_hash = null,
              link_token = null, stopped_by_participant_id = $3, decided_at = now()
        where id = $1 and initiative_id = $2 and status = 'pending' and pending_password_hash is not null
        returning participant_id, set_username`,
      [returnId, initiativeId, stoppedByParticipantId],
    );
    const row = rows[0];
    if (!row) {
      await client.query('rollback');
      return false;
    }
    if (row.set_username) await revertRequestUsername(client, row.participant_id);
    await client.query('commit');
    return true;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface ReturnLoginCandidate {
  returnId: string;
  passwordHash: string;
  pendingSalt: string | null;
  pendingKey: string | null;
  publicKey: string | null;
  eligible: boolean;
  eligibleAt: Date;
  authGeneration: number;
  held: boolean;
}

export async function findReturnForLogin(db: Queryable, participantId: string, km: Pick<ParticipantKeyManager, 'unwrapDek'>): Promise<ReturnLoginCandidate | null> {
  const { rows } = await db.query<{
    id: string;
    password_hash: string;
    eligible: boolean;
    eligible_at: Date;
    auth_generation: number;
    held: boolean;
    pending_password_salt: string | null;
    pending_private_key_by_password: string | null;
    public_key: string | null;
    content_dek_ref: string;
  }>(
    `select r.id, r.pending_password_hash as password_hash, i.content_dek_ref, (r.eligible_at <= now()) as eligible, r.eligible_at,
            p.auth_generation, (i.frozen or i.legal_hold) as held,
            r.pending_password_salt, r.pending_private_key_by_password, p.public_key
       from organizer_returns r
       join participants p on p.id = r.participant_id
       join initiatives i on i.id = r.initiative_id
      where r.participant_id = $1 and ${returnShownStatus('r')} = 'pending'
        and p.password_hash is null`,
    [participantId],
  );
  const row = rows[0];
  return row
    ? {
        returnId: row.id,
        passwordHash: (await openPasswordHash(km, row.content_dek_ref, row.password_hash)) ?? '',
        eligible: row.eligible,
        eligibleAt: row.eligible_at,
        authGeneration: row.auth_generation,
        held: row.held,
        pendingSalt: row.pending_password_salt,
        pendingKey: row.pending_private_key_by_password,
        publicKey: row.public_key,
      }
    : null;
}

export class ReturnNoLongerValidError extends Error {
  constructor() {
    super('the return request this sign-in proved is no longer pending');
    this.name = 'ReturnNoLongerValidError';
  }
}

// Runs inside the sign-in's own transaction: the password moves onto the row and the request closes, or
// the sign-in is refused. The retired credentials then drop their locked copies of the private key.
export async function completeReturnInside(
  client: PoolClient,
  participantId: string,
  returnId: string,
  provedGeneration: number,
): Promise<void> {
  const { rowCount: moved } = await client.query(
    `update participants p
        set password_hash = r.pending_password_hash,
            password_salt = r.pending_password_salt,
            -- Only the copy locked under THIS password: an older one would not open with it, and with no salt
            -- (a raw password) there may be no copy at all (participants_password_copy_has_salt).
            private_key_by_password = r.pending_private_key_by_password,
            -- v3.13 (Codex adversarial review, 2026-11-20): a recovery code of the other scheme than the password
            -- installed goes, so one row never holds a raw verifier beside a derived password or the reverse.
            recovery_selector = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.recovery_selector end,
            recovery_verifier_hash = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.recovery_verifier_hash end,
            private_key_by_recovery = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.private_key_by_recovery end,
            spent_recovery_selector = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.spent_recovery_selector end,
            spent_recovery_verifier_hash = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.spent_recovery_verifier_hash end,
            spent_recovery_at = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then null else p.spent_recovery_at end,
            recovery_code_acknowledged = case when (true and (r.pending_password_salt is not null) <> (p.private_key_by_recovery is not null) and p.recovery_verifier_hash is not null) then false else p.recovery_code_acknowledged end
       from organizer_returns r
      where p.id = $1 and r.id = $2 and r.participant_id = p.id
        and r.status = 'pending' and r.eligible_at <= now() and ${pendingReturnStillLive('r')}
        and r.pending_password_hash is not null
        and p.password_hash is null
        and p.auth_generation = $3
        and not exists (
          select 1 from initiatives i where i.id = r.initiative_id and (i.frozen or i.legal_hold)
        )`,
    [participantId, returnId, provedGeneration],
  );
  if (!moved) throw new ReturnNoLongerValidError();
  await promotePendingSecondHalf(client, participantId);
  const { rowCount: closed } = await client.query(
    `update organizer_returns r
        set status = 'completed', pending_password_hash = null, pending_password_salt = null, pending_private_key_by_password = null, decided_at = now()
      where r.id = $1 and r.status = 'pending' and r.eligible_at <= now() and ${pendingReturnStillLive('r')}`,
    [returnId],
  );
  if (!closed) throw new ReturnNoLongerValidError();
  await client.query(
    `update organizer_credentials
        set private_key_by_key = null, private_key_by_recovery = null, recovery_selector = null, recovery_verifier_hash = null
      where participant_id = $1 and revoked_at is not null`,
    [participantId],
  );
}
