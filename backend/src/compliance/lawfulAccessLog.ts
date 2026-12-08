// The legal-request log: an entry for each legal hold placed, renewed or released, each identifier check
// and each step of an export, with the group, the case reference, who ran it and when. Entries are chained
// by SHA-256 hashes, each to the one before, and the database refuses to change, delete or truncate them.
import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';

export type LawfulAccessAction =
  | 'export'
  | 'export-pending'
  | 'export-staged'
  | 'freeze'
  | 'unfreeze'
  | 'confirm-identity'
  | 'renew';

export interface LawfulAccessLogEntry {
  initiativeId: string;
  caseRef: string;
  runBy: string;
  generatedAt: string;
  action: LawfulAccessAction;
  recordCounts: Record<string, number> | null;
  payloadSha256: string | null;
  attemptId?: string | null;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export const CURRENT_HASH_VERSION = 2;

// An entry's hash covers what was done, to which group, under which case, by whom and when, its counts,
// the export's archive hash and the previous entry's hash. Entries in the current format also cover the
// export attempt's ID.
export function computeEntryHash(entry: LawfulAccessLogEntry, prevHash: string | null, hashVersion: number = CURRENT_HASH_VERSION): string {
  const base: Record<string, unknown> = {
    action: entry.action,
    caseRef: entry.caseRef,
    generatedAt: entry.generatedAt,
    initiativeId: entry.initiativeId,
    payloadSha256: entry.payloadSha256 ?? null,
    prevHash: prevHash ?? null,
    recordCounts: entry.recordCounts ?? null,
    runBy: entry.runBy,
  };
  if (hashVersion >= 2) base.attemptId = entry.attemptId ?? null;
  return createHash('sha256').update(stableStringify(base)).digest('hex');
}

export class FrozenTailError extends Error {
  constructor(isolation: string) {
    super(`a ${isolation} transaction reads the lawful access log's tail from a frozen view: pass tailFrom`);
    this.name = 'FrozenTailError';
  }
}

export interface AppendedLawfulAccessRow {
  seq: string;
  prevHash: string | null;
  entryHash: string;
}

// Appends one entry in the caller's transaction, under an exclusive lock on the log, so appends happen
// one at a time and no two link to the same previous entry. A transaction whose view is frozen reads the
// last entry through a separate connection while it holds that lock.
export async function appendLawfulAccessLog(
  client: PoolClient,
  entry: LawfulAccessLogEntry,
  opts: { tailFrom?: Pool } = {},
): Promise<AppendedLawfulAccessRow> {
  await client.query('lock table lawful_access_log in exclusive mode');
  const isolation = (await client.query<{ level: string }>("select current_setting('transaction_isolation') as level")).rows[0]?.level;
  if (isolation !== 'read committed' && !opts.tailFrom) throw new FrozenTailError(isolation ?? 'unknown');
  const tailSql = 'select entry_hash from lawful_access_log order by seq desc limit 1';
  const tail = await (isolation === 'read committed' ? client : opts.tailFrom!).query<{ entry_hash: string | null }>(tailSql);
  const prevHash = tail.rows[0]?.entry_hash ?? null;
  const entryHash = computeEntryHash(entry, prevHash, CURRENT_HASH_VERSION);
  const inserted = await client.query<{ seq: string }>(
    `insert into lawful_access_log
       (initiative_id, case_ref, run_by, generated_at, action, record_counts, payload_sha256, prev_hash, entry_hash, attempt_id, hash_version)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning seq`,
    [
      entry.initiativeId,
      entry.caseRef,
      entry.runBy,
      entry.generatedAt,
      entry.action,
      entry.recordCounts ? JSON.stringify(entry.recordCounts) : null,
      entry.payloadSha256,
      prevHash,
      entryHash,
      entry.attemptId ?? null,
      CURRENT_HASH_VERSION,
    ],
  );
  return { seq: inserted.rows[0]!.seq, prevHash, entryHash };
}

export interface IncompleteExport {
  initiativeId: string;
  caseRef: string;
  runBy: string;
  generatedAt: string;
  seq: string;
  attemptId: string | null;
  staged: boolean;
}

// Lists exports recorded as started but never recorded as finished, and marks those that had already
// written decrypted files to a temporary path, so each can be found and dealt with.
export async function findIncompleteExports(db: Pool): Promise<IncompleteExport[]> {
  const { rows } = await db.query<{
    initiative_id: string;
    case_ref: string;
    run_by: string;
    generated_at: Date;
    seq: string;
    attempt_id: string | null;
    staged: boolean;
  }>(
    `select p.initiative_id, p.case_ref, p.run_by, p.generated_at, p.seq, p.attempt_id,
            exists (
              select 1 from lawful_access_log st
               where st.action = 'export-staged'
                 and (
                   (p.attempt_id is not null and st.attempt_id = p.attempt_id)
                   or (p.attempt_id is null and st.initiative_id = p.initiative_id and st.case_ref = p.case_ref and st.seq > p.seq)
                 )
            ) as staged
       from lawful_access_log p
      where p.action = 'export-pending'
        and not exists (
          select 1 from lawful_access_log c
           where c.action = 'export'
             and (
               (p.attempt_id is not null and c.attempt_id = p.attempt_id)
               or (p.attempt_id is null and c.initiative_id = p.initiative_id and c.case_ref = p.case_ref and c.seq > p.seq)
             )
        )
      order by p.seq`,
  );
  return rows.map((r) => ({
    initiativeId: r.initiative_id,
    caseRef: r.case_ref,
    runBy: r.run_by,
    generatedAt: r.generated_at instanceof Date ? r.generated_at.toISOString() : String(r.generated_at),
    seq: r.seq,
    attemptId: r.attempt_id,
    staged: r.staged,
  }));
}

export interface LawfulAccessLogRow {
  seq: number;
  initiativeId: string;
  caseRef: string;
  action: string;
  runBy: string;
  generatedAt: Date;
  createdAt: Date;
  attemptId: string | null;
}

// Lists the log's entries in order, for one group or for all. The database roles of the web server and
// the operator console have no access to this table.
export async function listLawfulAccessLog(db: Pool, initiativeId?: string): Promise<LawfulAccessLogRow[]> {
  const { rows } = await db.query<{
    seq: string;
    initiative_id: string;
    case_ref: string;
    action: string;
    run_by: string;
    generated_at: Date;
    created_at: Date;
    attempt_id: string | null;
  }>(
    `select seq, initiative_id, case_ref, action, run_by, generated_at, created_at, attempt_id
       from lawful_access_log
      ${initiativeId ? 'where initiative_id = $1' : ''}
      order by seq asc`,
    initiativeId ? [initiativeId] : [],
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    initiativeId: r.initiative_id,
    caseRef: r.case_ref,
    action: r.action,
    runBy: r.run_by,
    generatedAt: r.generated_at,
    createdAt: r.created_at,
    attemptId: r.attempt_id,
  }));
}
