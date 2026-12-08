// Checks the legal-request log's hash chain, oldest entry first: each entry's stored hash must recompute
// from its own fields, and its link must equal the hash of the entry before it.
import type { Pool } from 'pg';
import { computeEntryHash, type LawfulAccessAction } from './lawfulAccessLog.js';

export interface LawfulAccessLogVerification {
  ok: boolean;
  total: number;
  preChain: number;
  chained: number;
  brokenAt: { seq: string; reason: string } | null;
}

interface Row {
  seq: string;
  initiative_id: string;
  case_ref: string;
  run_by: string;
  generated_at: Date;
  action: string;
  record_counts: Record<string, number> | null;
  payload_sha256: string | null;
  prev_hash: string | null;
  entry_hash: string | null;
  attempt_id: string | null;
  hash_version: number;
}

// Stops at the first entry that fails either check and says which. Entries written before the chain
// existed carry no hash: they are counted, and allowed only ahead of the first chained entry.
export async function verifyLawfulAccessLog(db: Pool): Promise<LawfulAccessLogVerification> {
  const { rows } = await db.query<Row>(
    `select seq, initiative_id, case_ref, run_by, generated_at, action,
            record_counts, payload_sha256, prev_hash, entry_hash, attempt_id, hash_version
     from lawful_access_log order by seq asc`,
  );

  let preChain = 0;
  let chained = 0;
  let expectedPrev: string | null = null;
  let seenChained = false;

  for (const row of rows) {
    if (row.entry_hash === null) {
      if (seenChained) {
        return { ok: false, total: rows.length, preChain, chained, brokenAt: { seq: row.seq, reason: 'unhashed row inside the chain (gap)' } };
      }
      preChain += 1;
      continue;
    }

    if (!seenChained) {
      seenChained = true;
      expectedPrev = null;
    }

    if ((row.prev_hash ?? null) !== expectedPrev) {
      return { ok: false, total: rows.length, preChain, chained, brokenAt: { seq: row.seq, reason: 'prev_hash does not match the previous entry (broken link / reorder)' } };
    }

    const recomputed = computeEntryHash(
      {
        initiativeId: row.initiative_id,
        caseRef: row.case_ref,
        runBy: row.run_by,
        generatedAt: row.generated_at.toISOString(),
        action: row.action as LawfulAccessAction,
        recordCounts: row.record_counts,
        payloadSha256: row.payload_sha256,
        attemptId: row.attempt_id,
      },
      row.prev_hash ?? null,
      row.hash_version,
    );
    if (recomputed !== row.entry_hash) {
      return { ok: false, total: rows.length, preChain, chained, brokenAt: { seq: row.seq, reason: 'entry_hash does not recompute (row content altered)' } };
    }

    chained += 1;
    expectedPrev = row.entry_hash;
  }

  return { ok: true, total: rows.length, preChain, chained, brokenAt: null };
}
