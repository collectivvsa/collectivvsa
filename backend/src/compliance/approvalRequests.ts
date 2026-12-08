// A named request for an approval, so an approver reads which action, group and case they are asked to
// approve before approving. Its short reference names the matter and authorizes nothing by itself.
import { randomInt } from 'node:crypto';
import type { Pool } from 'pg';
import type { DualControlAction } from './authorizations.js';

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const REFERENCE_LENGTH = 8;

export const REQUEST_TTL_HOURS = 72;
export const MAX_REQUEST_TTL_HOURS = 168;

export interface ApprovalRequestSummary {
  reference: string;
  action: DualControlAction;
  target: string;
  caseRef: string;
  requestedBy: string | null;
  createdAt: Date;
  expiresAt: Date;
}

function generateReference(): string {
  let out = '';
  for (let i = 0; i < REFERENCE_LENGTH; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

// Files a request over the privileged connection the legal-request tools use. The approver's database
// role can read requests but not create them. A request lasts 72 hours by default and a week at most.
export async function createApprovalRequest(
  db: Pool,
  params: {
    action: DualControlAction;
    target: string;
    caseRef: string;
    requestedBy: string | null;
    ttlHours?: number;
  },
): Promise<{ reference: string; expiresAt: Date }> {
  const ttl = params.ttlHours ?? REQUEST_TTL_HOURS;
  if (ttl <= 0 || ttl > MAX_REQUEST_TTL_HOURS) {
    throw new Error(`ttlHours must be between 1 and ${MAX_REQUEST_TTL_HOURS}`);
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const reference = generateReference();
    try {
      const { rows } = await db.query<{ expires_at: Date }>(
        `insert into compliance_approval_requests (reference, action, target, case_ref, requested_by, expires_at)
         values ($1, $2, $3, $4, $5, now() + ($6 || ' hours')::interval)
         returning expires_at`,
        [reference, params.action, params.target, params.caseRef, params.requestedBy, String(ttl)],
      );
      return { reference, expiresAt: rows[0]!.expires_at };
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== '23505') throw err;
    }
  }
  throw new Error('could not mint an unused approval reference after 5 attempts');
}

// Looks a reference up for an approver. An unknown, expired or cancelled reference gets the same empty
// answer.
export async function findOpenApprovalRequest(
  approverDb: Pool,
  reference: string,
): Promise<ApprovalRequestSummary | null> {
  const { rows } = await approverDb.query<{
    reference: string;
    action: string;
    target: string;
    case_ref: string;
    requested_by: string | null;
    created_at: Date;
    expires_at: Date;
  }>(
    `select reference, action, target, case_ref, requested_by, created_at, expires_at
       from compliance_approval_requests
      where reference = $1 and cancelled_at is null and expires_at > now()`,
    [reference],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    reference: row.reference,
    action: row.action as DualControlAction,
    target: row.target,
    caseRef: row.case_ref,
    requestedBy: row.requested_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export async function cancelApprovalRequest(db: Pool, reference: string): Promise<boolean> {
  const result = await db.query(
    'update compliance_approval_requests set cancelled_at = now() where reference = $1 and cancelled_at is null',
    [reference],
  );
  return (result.rowCount ?? 0) > 0;
}
