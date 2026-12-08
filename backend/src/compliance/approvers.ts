// The approvers for the actions that need two people. Each approver's secret is stored only as a bcrypt
// hash, made and checked inside the database.
import type { Pool } from 'pg';
import { randomBytes } from 'node:crypto';

export interface EnrolledApprover {
  id: string;
  secret: string;
}

// Enrolls an approver with a random 24-byte secret, or a supplied one, and stores only its bcrypt hash.
export async function enrollApprover(
  db: Pool,
  label: string,
  addedBy: string | null,
  suppliedSecret?: string,
): Promise<EnrolledApprover> {
  const secret = suppliedSecret ?? randomBytes(24).toString('base64url');
  const { rows } = await db.query<{ id: string }>(
    `insert into compliance_approvers (label, secret_hash, added_by)
     values ($1, crypt($2, gen_salt('bf', 10)), $3) returning id`,
    [label, secret, addedBy],
  );
  return { id: rows[0]!.id, secret };
}

export async function assertAccountCanTakeApprover(db: Pool, adminUsername: string): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    'select id from admin_accounts where username = $1 and revoked_at is null',
    [adminUsername],
  );
  const account = rows[0];
  if (!account) throw new Error(`no active admin account named "${adminUsername}"`);
  const { rows: taken } = await db.query<{ label: string }>(
    'select label from compliance_approvers where admin_account_id = $1',
    [account.id],
  );
  if (taken[0]) throw new Error(`that account is already linked to approver "${taken[0].label}"`);
}

// Links an approver to an operator console account and makes that account an approver, in one
// transaction. An approver account loses the rest of the operator console, so the same account cannot
// both operate and approve.
export async function linkApproverToAccount(
  db: Pool,
  params: { approverId: string; adminUsername: string },
): Promise<{ accountId: string }> {
  const client = await db.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ id: string; role: string }>(
      'select id, role from admin_accounts where username = $1 and revoked_at is null',
      [params.adminUsername],
    );
    const account = rows[0];
    if (!account) throw new Error(`no active admin account named "${params.adminUsername}"`);

    const { rows: taken } = await client.query<{ label: string }>(
      'select label from compliance_approvers where admin_account_id = $1 and id <> $2',
      [account.id, params.approverId],
    );
    if (taken[0]) throw new Error(`that account is already linked to approver "${taken[0].label}"`);

    await client.query('update admin_accounts set role = $2 where id = $1', [account.id, 'approver']);
    const res = await client.query(
      'update compliance_approvers set admin_account_id = $2 where id = $1 and revoked_at is null',
      [params.approverId, account.id],
    );
    if (res.rowCount === 0) throw new Error('no active approver with that id');
    await client.query('commit');
    return { accountId: account.id };
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

// Revoking keeps the row and sets the date. A revoked approver's secret stops working and their unused
// approvals stop counting.
export async function revokeApprover(db: Pool, id: string): Promise<boolean> {
  const result = await db.query(
    'update compliance_approvers set revoked_at = now() where id = $1 and revoked_at is null',
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

export interface ApproverListing {
  id: string;
  label: string;
  addedAt: Date;
  addedBy: string | null;
  revokedAt: Date | null;
}

export async function listApprovers(db: Pool): Promise<ApproverListing[]> {
  const { rows } = await db.query<{ id: string; label: string; added_at: Date; added_by: string | null; revoked_at: Date | null }>(
    'select id, label, added_at, added_by, revoked_at from compliance_approvers order by added_at, id',
  );
  return rows.map((r) => ({ id: r.id, label: r.label, addedAt: r.added_at, addedBy: r.added_by, revokedAt: r.revoked_at }));
}

export async function countActiveApprovers(db: Pool): Promise<number> {
  const { rows } = await db.query<{ count: string }>('select count(*)::int as count from compliance_approvers where revoked_at is null');
  return Number(rows[0]?.count ?? 0);
}

export interface VerifiedApprover {
  id: string;
  label: string;
}

// Checks an approver's ID and secret inside the database, against approvers who are not revoked.
export async function verifyApproverSecret(db: Pool, approverId: string, secret: string): Promise<VerifiedApprover | null> {
  const { rows } = await db.query<{ id: string; label: string; ok: boolean }>(
    `select id, label, (secret_hash = crypt($2, secret_hash)) as ok
     from compliance_approvers where id = $1 and revoked_at is null`,
    [approverId, secret],
  );
  const row = rows[0];
  return row?.ok ? { id: row.id, label: row.label } : null;
}
