import type { Pool, PoolClient } from 'pg';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';

type Queryable = Pool | PoolClient;

export type ParticipationKind = 'poll' | 'strike' | 'meeting' | 'test';

export interface ParticipationEntry {
  kind: ParticipationKind;
  outcome: 'closed' | 'completed' | 'cancelled';
  endedAt: string;
  count: number;
  secondCount: number | null;
}

export type ParticipationKeyManager = Pick<ApiKeyManager, 'wrapDek'> & Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

async function dekRefFor(client: Queryable, initiativeId: string): Promise<string> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  const ref = rows[0]?.content_dek_ref;
  if (!ref) throw new Error('participation: initiative not found');
  return ref;
}

export async function recordParticipation(
  client: Queryable,
  km: ParticipationKeyManager,
  initiativeId: string,
  entry: ParticipationEntry,
  audience: 'all' | 'verified' = 'all',
): Promise<void> {
  const enc = await km.wrapDek(await dekRefFor(client, initiativeId), JSON.stringify(entry));
  await client.query('insert into participation_events (initiative_id, entry_enc, audience) values ($1, $2, $3)', [initiativeId, enc, audience]);
}

export const MAX_PARTICIPATION_ENTRIES = 500;

export async function listParticipation(
  client: Queryable,
  km: ParticipationKeyManager,
  initiativeId: string,
  includeVerified: boolean,
): Promise<Array<ParticipationEntry & { verifiedOnly: boolean }>> {
  const dekRef = await dekRefFor(client, initiativeId);
  const { rows } = await client.query<{ entry_enc: Buffer; audience: 'all' | 'verified' }>(
    `select entry_enc, audience from participation_events where initiative_id = $1 and (audience = 'all' or $3)
      order by created_at asc, id asc limit $2`,
    [initiativeId, MAX_PARTICIPATION_ENTRIES, includeVerified],
  );
  const out: Array<ParticipationEntry & { verifiedOnly: boolean }> = [];
  for (const row of rows) {
    try {
      out.push({ ...(JSON.parse(await km.unwrapDek(dekRef, row.entry_enc)) as ParticipationEntry), verifiedOnly: row.audience === 'verified' });
    } catch {
    }
  }
  return out;
}

export async function countParticipation(client: Queryable, initiativeId: string, includeVerified: boolean): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    "select count(*) as count from participation_events where initiative_id = $1 and (audience = 'all' or $2)",
    [initiativeId, includeVerified],
  );
  return Number(rows[0]?.count ?? 0);
}
