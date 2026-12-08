// The one-time conversion of answers stored before the fingerprint: each row gets its member's fingerprint
// and confirmation, and its member id is emptied. A group under a legal hold, or closing, is left as it is
// and only counted.
import type { Pool, PoolClient } from 'pg';
import { answerLink, answerLinkKey, type AnswerKeyManager } from './answerLink.js';

export interface ConversionResult {
  groups: number;
  rows: number;
  skippedHeld: number;
  skippedClosing: number;
  failed: number;
}

interface LegacyRow {
  participant_id: string;
  confirmed: boolean;
  scope: string;
}

const TABLES = [
  { table: 'strike', name: 'strike_commitments', scope: "''", where: 't.initiative_id = $1' },
  { table: 'meeting', name: 'meeting_commitments', scope: "''", where: 't.initiative_id = $1' },
  { table: 'pledge', name: 'authorization_pledges', scope: "''", where: 't.initiative_id = $1' },
  { table: 'test', name: 'test_commitments', scope: "''", where: 't.initiative_id = $1' },
  { table: 'verified', name: 'verified_event_answers', scope: 't.kind', where: 't.initiative_id = $1' },
  { table: 'poll', name: 'poll_responses', scope: 't.poll_id::text', where: 't.poll_id in (select id from posts where initiative_id = $1)' },
] as const;

async function convertGroup(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string): Promise<number> {
  let converted = 0;
  for (const t of TABLES) {
    const { rows } = await client.query<LegacyRow>(
      `select t.participant_id, p.confirmed, ${t.scope} as scope
         from ${t.name} t join participants p on p.id = t.participant_id
        where ${t.where} and t.participant_id is not null`,
      [initiativeId],
    );
    if (rows.length === 0) continue;
    const groupKey = await key();
    const links = rows.map((r) => answerLink(groupKey, t.table, r.scope, r.participant_id));
    const scopeMatch = t.table === 'poll' ? 't.poll_id::text = v.scope' : t.table === 'verified' ? 't.kind = v.scope' : 'true';
    const { rowCount } = await client.query(
      `update ${t.name} t
          set member_link = v.link, confirmed = v.confirmed, participant_id = null
         from unnest($1::uuid[], $2::text[], $3::boolean[], $4::text[]) as v(participant_id, link, confirmed, scope)
        where t.participant_id = v.participant_id and ${scopeMatch}`,
      [rows.map((r) => r.participant_id), links, rows.map((r) => r.confirmed), rows.map((r) => r.scope)],
    );
    converted += rowCount ?? 0;
  }
  return converted;
}

// Converts every group that is neither under a legal hold nor closing, and counts the rest.
export async function convertAnswerLinks(db: Pool, km: AnswerKeyManager): Promise<ConversionResult> {
  const result: ConversionResult = { groups: 0, rows: 0, skippedHeld: 0, skippedClosing: 0, failed: 0 };
  const { rows: groups } = await db.query<{ id: string }>('select id from initiatives order by id');
  for (const { id } of groups) {
    const client = await db.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ content_dek_ref: string; legal_hold: boolean; status: string; close_requested_at: Date | null }>(
        'select content_dek_ref, legal_hold, status, close_requested_at from initiatives where id = $1 for update',
        [id],
      );
      const g = rows[0];
      if (!g) {
        await client.query('rollback');
        continue;
      }
      if (g.legal_hold) {
        await client.query('rollback');
        result.skippedHeld++;
        continue;
      }
      if (g.status === 'closing' || g.close_requested_at !== null) {
        await client.query('rollback');
        result.skippedClosing++;
        continue;
      }
      let derived: Promise<Buffer> | null = null;
      const converted = await convertGroup(client, () => (derived ??= answerLinkKey(km, g.content_dek_ref)), id);
      await client.query('commit');
      if (converted > 0) result.groups++;
      result.rows += converted;
    } catch {
      await client.query('rollback').catch(() => undefined);
      result.failed++;
    } finally {
      client.release();
    }
  }
  return result;
}
