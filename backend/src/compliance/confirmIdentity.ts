// Answers yes or no: did a member join this group with an identifier a legal request already names (an
// email address, a sign-in account ID or a username)? It never lists members, and the legal-request log
// records the case and the answers, never the identifier.
import type { Pool } from 'pg';
import { normalizeEmail } from '../auth/normalizeEmail.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import { appendLawfulAccessLog } from './lawfulAccessLog.js';
import { consumeApprovals, countDistinctApprovals, InsufficientApprovalsError, REQUIRED_APPROVALS } from './authorizations.js';
import { InitiativeNotFoundError } from './exportFrozenInitiative.js';
import { computeUsernameHashDigest, usernameHashOf, type UsernameIndexer } from '../participants/username.js';

export type IdentifierType = 'email' | 'sub' | 'username';

// At most 20 identifiers may be checked under one group and case. Checking more needs a new case.
export const CONFIRM_IDENTITY_CAP_PER_CASE = 20;

export class ConfirmIdentityCapError extends Error {
  constructor(readonly caseRef: string, readonly cap: number) {
    super(`confirm-identity: per-case cap of ${cap} reached for case ${caseRef} -- open a new case to test more candidates`);
    this.name = 'ConfirmIdentityCapError';
  }
}

export interface IdentityKeyDeriver {
  deriveIdentityKey(dekRef: string, initiativeId: string): Promise<Buffer>;
}

export interface ConfirmIdentityResult {
  matched: boolean;
  confirmedMembership: boolean;
  approvedBy: string[];
}

// Each check uses up two approvals for this group and case and adds one entry to the log. The fingerprint
// is computed with the group's content key, so it answers only while the group exists. A second answer
// says whether the identifier confirmed a membership, never whose.
export async function confirmCandidateIdentity(
  db: Pool,
  keys: IdentityKeyDeriver & UsernameIndexer,
  opts: { initiativeId: string; value: string; type: IdentifierType; caseRef: string; runBy: string; generatedAt: string },
): Promise<ConfirmIdentityResult> {
  const { initiativeId } = opts;

  const exists = await db.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [
    initiativeId,
  ]);
  const contentDekRef = exists.rows[0]?.content_dek_ref;
  if (contentDekRef === undefined) throw new InitiativeNotFoundError(initiativeId);

  const prior = await db.query<{ count: number }>(
    "select count(*)::int as count from lawful_access_log where initiative_id = $1 and case_ref = $2 and action = 'confirm-identity'",
    [initiativeId, opts.caseRef],
  );
  if ((prior.rows[0]?.count ?? 0) >= CONFIRM_IDENTITY_CAP_PER_CASE) {
    throw new ConfirmIdentityCapError(opts.caseRef, CONFIRM_IDENTITY_CAP_PER_CASE);
  }

  const have = await countDistinctApprovals(db, { action: 'confirm-identity', target: initiativeId, caseRef: opts.caseRef });
  if (have < REQUIRED_APPROVALS) {
    throw new InsufficientApprovalsError('confirm-identity', initiativeId, have, REQUIRED_APPROVALS);
  }

  let matched: boolean;
  let confirmedMembership: boolean;
  if (opts.type === 'username') {
    const digest = await computeUsernameHashDigest(keys, contentDekRef, await usernameHashOf(initiativeId, opts.value));
    const hit = await db.query('select 1 from participants where initiative_id = $1 and username_hash_digest = $2 limit 1', [
      initiativeId,
      digest,
    ]);
    matched = hit.rows.length > 0;
    confirmedMembership = false;
  } else {
    const normalized = opts.type === 'email' ? normalizeEmail(opts.value) : opts.value;
    const initiativeKey = await keys.deriveIdentityKey(contentDekRef, initiativeId);
    const digest = computeIdentityDigest(initiativeKey, normalized);

    const hit = await db.query('select 1 from participants where initiative_id = $1 and identity_digest = $2 limit 1', [
      initiativeId,
      digest,
    ]);
    matched = hit.rows.length > 0;
    const confirmedHit = await db.query('select 1 from confirmed_identities where initiative_id = $1 and digest = $2 limit 1', [
      initiativeId,
      digest,
    ]);
    confirmedMembership = confirmedHit.rows.length > 0;
  }

  let approvedBy: string[] = [];
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [`confirm-identity:${initiativeId}:${opts.caseRef}`]);
    const capNow = await client.query<{ count: number }>(
      "select count(*)::int as count from lawful_access_log where initiative_id = $1 and case_ref = $2 and action = 'confirm-identity'",
      [initiativeId, opts.caseRef],
    );
    if ((capNow.rows[0]?.count ?? 0) >= CONFIRM_IDENTITY_CAP_PER_CASE) {
      await client.query('rollback');
      throw new ConfirmIdentityCapError(opts.caseRef, CONFIRM_IDENTITY_CAP_PER_CASE);
    }
    approvedBy = await consumeApprovals(client, { action: 'confirm-identity', target: initiativeId, caseRef: opts.caseRef });
    await appendLawfulAccessLog(client, {
      initiativeId,
      caseRef: opts.caseRef,
      runBy: opts.runBy,
      generatedAt: opts.generatedAt,
      action: 'confirm-identity',
      recordCounts: { matched: matched ? 1 : 0, confirmedMembership: confirmedMembership ? 1 : 0 },
      payloadSha256: null,
    });
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  return { matched, confirmedMembership, approvedBy };
}
