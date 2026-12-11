// The group's participation history: one entry per ended poll, strike, meeting or structure test, with
// totals only, encrypted under the content key. An entry marked verified-only is listed only when the
// caller asks.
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

// Records an ended event's totals, encrypted under the content key, marked for the whole group or
// verified-only.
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

export const PARTICIPATION_PAGE = 50;

export const LAST_TEST_LOOK = 500;

export type ParticipationCursor = { at: string; id: string };

const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function parseParticipationCursor(value: string): ParticipationCursor | null {
  const m = CURSOR_RE.exec(value);
  return m ? { at: m[1]!, id: m[2]! } : null;
}

type EntryRow = { id: string; at: string; entry_enc: Buffer; audience: 'all' | 'verified' };

async function entryRows(
  client: Queryable,
  initiativeId: string,
  includeVerified: boolean,
  before: ParticipationCursor | null,
  limit: number,
): Promise<EntryRow[]> {
  const { rows } = await client.query<EntryRow>(
    `select id, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, entry_enc, audience
       from participation_events
      where initiative_id = $1 and (audience = 'all' or $3)
        and ($4::timestamptz is null or (created_at, id) < ($4::timestamptz, $5::uuid))
      order by created_at desc, id desc
      limit $2`,
    [initiativeId, limit, includeVerified, before?.at ?? null, before?.id ?? null],
  );
  return rows;
}

async function openEntry(
  km: ParticipationKeyManager,
  dekRef: string,
  row: EntryRow,
): Promise<(ParticipationEntry & { verifiedOnly: boolean }) | null> {
  try {
    return { ...(JSON.parse(await km.unwrapDek(dekRef, row.entry_enc)) as ParticipationEntry), verifiedOnly: row.audience === 'verified' };
  } catch {
    return null;
  }
}

// Lists one page of entries: the newest by default, or those before a given entry. Each page is shown
// oldest first, leaving out any entry that does not open.
export async function pageParticipation(
  client: Queryable,
  km: ParticipationKeyManager,
  initiativeId: string,
  includeVerified: boolean,
  opts: { before: ParticipationCursor | null; limit: number },
): Promise<{ entries: Array<ParticipationEntry & { verifiedOnly: boolean }>; earlier: string | null }> {
  const dekRef = await dekRefFor(client, initiativeId);
  const rows = await entryRows(client, initiativeId, includeVerified, opts.before, opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  const oldest = page.at(-1);
  const entries: Array<ParticipationEntry & { verifiedOnly: boolean }> = [];
  for (const row of [...page].reverse()) {
    const entry = await openEntry(km, dekRef, row);
    if (entry) entries.push(entry);
  }
  return { entries, earlier: rows.length > opts.limit && oldest ? `${oldest.at}|${oldest.id}` : null };
}

// For the Where we stand card: the newest completed structure test the whole group can see, looked for
// among the newest 500 entries the whole group can see.
export async function lastCompletedTest(
  client: Queryable,
  km: ParticipationKeyManager,
  initiativeId: string,
): Promise<(ParticipationEntry & { verifiedOnly: boolean }) | null> {
  const dekRef = await dekRefFor(client, initiativeId);
  const batch = 100;
  let before: ParticipationCursor | null = null;
  for (let looked = 0; looked < LAST_TEST_LOOK; looked += batch) {
    const rows = await entryRows(client, initiativeId, false, before, Math.min(batch, LAST_TEST_LOOK - looked));
    for (const row of rows) {
      const entry = await openEntry(km, dekRef, row);
      if (entry && entry.kind === 'test' && entry.outcome === 'completed') return entry;
    }
    const oldest = rows.at(-1);
    if (rows.length < batch || !oldest) return null;
    before = { at: oldest.at, id: oldest.id };
  }
  return null;
}

// How many entries are stored, for the Data tab.
export async function countParticipation(client: Queryable, initiativeId: string, includeVerified: boolean): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    "select count(*) as count from participation_events where initiative_id = $1 and (audience = 'all' or $2)",
    [initiativeId, includeVerified],
  );
  return Number(rows[0]?.count ?? 0);
}
