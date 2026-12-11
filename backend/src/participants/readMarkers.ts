// A member's read markers, how far they have read in each chat, kept as one value encrypted with the
// group's content key and opened by the web server only when it needs that member's own markers.
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;
export interface MarkerKeys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}

export const MARKER_COLUMNS = {
  feed: 'read_feed_at',
  room: 'read_room_at',
  support: 'read_support_at',
  team: 'read_team_at',
  verified: 'read_verified_at',
  refsFeed: 'refs_feed_at',
  refsRoom: 'refs_room_at',
  refsVerified: 'refs_verified_at',
} as const;
export type MarkerKey = keyof typeof MARKER_COLUMNS;
export type Markers = Record<MarkerKey, string | null>;
export const MARKER_KEYS = Object.keys(MARKER_COLUMNS) as MarkerKey[];

const EMPTY: Markers = Object.fromEntries(MARKER_KEYS.map((k) => [k, null])) as Markers;
const US = (expr: string) => `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const CANONICAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function laterTime(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

export function canonicalTime(at: string): string | null {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().replace('Z', '000Z');
}

export function wireTime(at: string | null): string | null {
  return at === null ? null : new Date(Date.parse(at)).toISOString();
}

export interface MarkerState {
  markers: Markers;
  plain: Set<MarkerKey>;
  now: string;
  dekRef: string;
}

function opened(raw: string | null): Markers {
  if (raw === null) return { ...EMPTY };
  const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
  const out = { ...EMPTY };
  for (const k of MARKER_KEYS) {
    const v = parsed[k];
    if (typeof v === 'string' && CANONICAL.test(v)) out[k] = v;
  }
  return out;
}

async function load(db: Queryable, km: Pick<MarkerKeys, 'unwrapDek'>, participantId: string, lock: boolean): Promise<MarkerState | null> {
  const { rows } = await db.query<Record<MarkerKey, string | null> & { read_markers_enc: Buffer | null; content_dek_ref: string; now_us: string }>(
    `select p.read_markers_enc, i.content_dek_ref, ${US('now()')} as now_us,
            ${MARKER_KEYS.map((k) => `${US(`p.${MARKER_COLUMNS[k]}`)} as "${k}"`).join(', ')}
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1${lock ? ' for update of p' : ''}`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  const sealed = opened(row.read_markers_enc ? await km.unwrapDek(row.content_dek_ref, row.read_markers_enc) : null);
  const markers = { ...EMPTY };
  const plain = new Set<MarkerKey>();
  for (const k of MARKER_KEYS) {
    if (row[k] !== null) plain.add(k);
    markers[k] = laterTime(sealed[k], row[k]);
  }
  return { markers, plain, now: row.now_us, dekRef: row.content_dek_ref };
}

export async function readMarkerState(db: Queryable, km: Pick<MarkerKeys, 'unwrapDek'>, participantId: string): Promise<MarkerState | null> {
  return load(db, km, participantId, false);
}

export type MarkerMove = string | 'now';

async function inTransaction<T>(db: Queryable, run: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!('release' in db)) {
    const client = await db.connect();
    try {
      await client.query('begin');
      const out = await run(client);
      await client.query('commit');
      return out;
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
  return run(db);
}

export async function moveMarkers(db: Queryable, km: MarkerKeys, participantId: string, moves: Partial<Record<MarkerKey, MarkerMove>>): Promise<Markers | null> {
  return inTransaction(db, async (client) => {
    const state = await load(client, km, participantId, true);
    if (!state) return null;
    const next = { ...state.markers };
    for (const k of MARKER_KEYS) {
      const move = moves[k];
      if (move === undefined) continue;
      next[k] = laterTime(next[k], move === 'now' ? state.now : canonicalTime(move));
    }
    await client.query(
      `update participants set read_markers_enc = $2, ${MARKER_KEYS.map((k) => `${MARKER_COLUMNS[k]} = null`).join(', ')} where id = $1`,
      [participantId, await km.wrapDek(state.dekRef, JSON.stringify(next))],
    );
    if (next.team !== null) {
      await client.query(
        `delete from member_notice_routes r using team_messages m
          where r.participant_id = $1 and r.notice = 'team_message' and m.id = r.ref
            and m.created_at < $2::timestamptz + interval '1 millisecond'`,
        [participantId, next.team],
      );
    }
    return next;
  });
}
