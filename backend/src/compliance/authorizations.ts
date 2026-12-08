// Approvals for the actions that need two people: exporting a group, releasing a legal hold and checking
// an identifier. Each action needs unexpired approvals from two different approvers who are not revoked,
// for the same group and case, and uses them up.
import type { Pool, PoolClient } from 'pg';

export type DualControlAction = 'export' | 'unfreeze' | 'confirm-identity';

export const REQUIRED_APPROVALS = 2;

// An approval expires within seven days. When it is made with an approver's secret, the database itself
// refuses a later expiry.
export const MAX_APPROVAL_TTL_HOURS = 7 * 24;

export const APPROVAL_TTL_TOO_LONG_CODE = '22023';

export class InsufficientApprovalsError extends Error {
  constructor(
    readonly action: DualControlAction,
    readonly target: string,
    readonly have: number,
    readonly need: number,
  ) {
    super(
      `dual-control: ${have} of ${need} distinct approvals present for ${action} of ${target} -- ` +
        `have an approver run: approve-legal-action --action=${action} --target=${target} --case=<ref>`,
    );
    this.name = 'InsufficientApprovalsError';
  }
}

export interface RecordAuthorizationInput {
  action: DualControlAction;
  target: string;
  caseRef: string;
  approverId: string;
  secret: string;
  expiresAt: string;
}

// Records one approval through a database function that checks the approver's secret and records the
// approval under that approver's ID only, so one approver cannot record another's.
export async function recordAuthorization(db: Pool, input: RecordAuthorizationInput): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `select record_authorization($1, $2, $3, $4, $5, $6) as id`,
    [input.approverId, input.secret, input.action, input.target, input.caseRef, input.expiresAt],
  );
  return rows[0]!.id;
}

// Records one approval for an approver signed in to the operator console. The approver is found from the
// signed-in account, and a revoked approver is refused.
export async function recordAuthorizationByAccount(
  db: Pool,
  input: {
    adminAccountId: string;
    action: DualControlAction;
    target: string;
    caseRef: string;
    expiresAt: string;
  },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    'select record_authorization_by_account($1, $2, $3, $4, $5) as id',
    [input.adminAccountId, input.action, input.target, input.caseRef, input.expiresAt],
  );
  return rows[0]!.id;
}

// Gives an approver the number of approvals recorded for one matter, through a database function. The
// approver's database role cannot read the approvals themselves, so it cannot see other matters or who
// else approved.
export async function countDistinctApprovalsAsApprover(
  db: Pool,
  sel: { action: DualControlAction; target: string; caseRef: string },
): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    'select count_distinct_approvals($1, $2, $3) as count',
    [sel.action, sel.target, sel.caseRef],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function countDistinctApprovals(
  db: Pool | PoolClient,
  sel: { action: DualControlAction; target: string; caseRef: string },
): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    `select count(distinct ca.approver_id)::int as count
     from compliance_authorizations ca
     join compliance_approvers ap on ap.id = ca.approver_id
     where ca.action = $1 and ca.target = $2 and ca.case_ref = $3
       and ca.consumed_at is null and ca.expires_at > now() and ap.revoked_at is null`,
    [sel.action, sel.target, sel.caseRef],
  );
  return Number(rows[0]?.count ?? 0);
}

// Inside the action's own transaction, locks the matching approvals, takes one from each of two different
// approvers and marks them used. With fewer than two, the action is refused and its transaction rolls
// back.
export async function consumeApprovals(
  client: PoolClient,
  sel: { action: DualControlAction; target: string; caseRef: string; need?: number },
): Promise<string[]> {
  const need = sel.need ?? REQUIRED_APPROVALS;
  const { rows } = await client.query<{ id: string; approver_id: string }>(
    `select ca.id, ca.approver_id
     from compliance_authorizations ca
     join compliance_approvers ap on ap.id = ca.approver_id
     where ca.action = $1 and ca.target = $2 and ca.case_ref = $3
       and ca.consumed_at is null and ca.expires_at > now() and ap.revoked_at is null
     order by ca.created_at, ca.id
     for update of ca`,
    [sel.action, sel.target, sel.caseRef],
  );

  const seen = new Set<string>();
  const chosen: { id: string; approverId: string }[] = [];
  for (const row of rows) {
    if (seen.has(row.approver_id)) continue;
    seen.add(row.approver_id);
    chosen.push({ id: row.id, approverId: row.approver_id });
    if (chosen.length === need) break;
  }
  if (chosen.length < need) {
    throw new InsufficientApprovalsError(sel.action, sel.target, chosen.length, need);
  }

  await client.query('update compliance_authorizations set consumed_at = now() where id = any($1)', [chosen.map((c) => c.id)]);
  return chosen.map((c) => c.approverId);
}
