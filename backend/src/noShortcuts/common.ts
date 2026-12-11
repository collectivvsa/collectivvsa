// Shared by the organizing features: totals that move in five-minute steps, and each member's own
// organizing record, encrypted with the group's content key.
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { msUntilNextRosterMark, rosterVisibleAsOf } from '../participants/repository.js';
import { sealedNameOf, type SealedName } from '../participants/username.js';

export type Queryable = Pool | PoolClient;

export interface NoShortcutsKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

// Totals are served as of the last window boundary, and an answer given now starts counting at the next,
// so polling a total does not show when someone acted.
export function totalsAsOf(windowMs: number, now: number = Date.now()): Date | null {
  return rosterVisibleAsOf(windowMs, now);
}

export function msUntilNextTotals(windowMs: number, now: number = Date.now()): number | null {
  return msUntilNextRosterMark(windowMs, now);
}

export function countsFrom(windowMs: number, now: number = Date.now()): Date {
  if (windowMs <= 0) return new Date(now);
  return new Date(Math.ceil(now / windowMs) * windowMs);
}

export function countingCutoff(windowMs: number, now: number = Date.now()): Date {
  return totalsAsOf(windowMs, now) ?? new Date(now);
}

export async function contentDekRef(client: Queryable, initiativeId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId]);
  return rows[0]?.content_dek_ref ?? null;
}

export type LadderLevel = 0 | 1 | 2 | 3;
export const LADDER_LEVELS: readonly LadderLevel[] = [0, 1, 2, 3];

// A member's organizing record: their level and area, when a lead marked them verified in person (never
// who), and their key material for the Verified chat, all in one encrypted value.
export interface OrganizingMeta {
  level?: LadderLevel;
  previousLevel?: LadderLevel;
  levelChangedAt?: string;
  area?: string | null;
  previousArea?: string | null;
  areaChangedAt?: string;
  verifiedAt?: string;
  verifiedKey?: VerifiedKeyMaterial;
}

export interface VerifiedKeyMaterial {
  publicKey: string;
  copies: Array<{ epoch: number; sealedKey: string }>;
  handOvers: Array<{ epoch: number; sealedKey: string }>;
  request?: { proofEpoch: number; proof: string; at: string };
  advance?: { proofEpoch: number; proof: string };
}

export function isVerifiedMeta(meta: OrganizingMeta | null | undefined): boolean {
  return typeof meta?.verifiedAt === 'string';
}

export function isLadderLevel(v: unknown): v is LadderLevel {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

const OPENED_FOR_MS = 5 * 60 * 1000;
const OPENED_KEPT = 20_000;
const openedMeta = new Map<string, { meta: OrganizingMeta; at: number }>();

export async function decodeOrganizingMeta(km: Pick<NoShortcutsKeyManager, 'unwrapDek'>, dekRef: string, enc: Buffer | null): Promise<OrganizingMeta> {
  if (!enc) return {};
  const id = `${dekRef}:${createHash('sha256').update(enc).digest('base64')}`;
  const now = Date.now();
  const kept = openedMeta.get(id);
  if (kept && now - kept.at < OPENED_FOR_MS) return structuredClone(kept.meta);
  const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('organizing meta is not a JSON object');
  openedMeta.delete(id);
  if (openedMeta.size >= OPENED_KEPT) openedMeta.delete(openedMeta.keys().next().value!);
  openedMeta.set(id, { meta: structuredClone(parsed as OrganizingMeta), at: now });
  return parsed as OrganizingMeta;
}

// A raise shows to the group only from the next boundary. A lowering shows at once.
export function shownLevel(meta: OrganizingMeta, asOf: Date | null): LadderLevel {
  const level = isLadderLevel(meta.level) ? meta.level : 0;
  if (!asOf || !meta.levelChangedAt) return level;
  const previous = isLadderLevel(meta.previousLevel) ? meta.previousLevel : 0;
  return new Date(meta.levelChangedAt) > asOf && level > previous ? previous : level;
}

// An area change counts from the next boundary.
export function shownArea(meta: OrganizingMeta, asOf: Date | null): string | null {
  const area = meta.area ?? null;
  if (!asOf || !meta.areaChangedAt) return area;
  return new Date(meta.areaChangedAt) > asOf ? (meta.previousArea ?? null) : area;
}

export function withLevel(meta: OrganizingMeta, level: LadderLevel, windowMs: number, now: number = Date.now()): OrganizingMeta {
  return {
    ...meta,
    previousLevel: shownLevel(meta, totalsAsOf(windowMs, now)),
    level,
    levelChangedAt: new Date(now).toISOString(),
  };
}

export function withArea(meta: OrganizingMeta, area: string | null, windowMs: number, now: number = Date.now()): OrganizingMeta {
  return {
    ...meta,
    previousArea: shownArea(meta, totalsAsOf(windowMs, now)),
    area,
    areaChangedAt: new Date(now).toISOString(),
  };
}

// Reads the members who joined before the boundary and decrypts their records in memory. Nothing here is
// indexed. A sealed name is read only for a member a caller names.
export async function membersWithMeta(
  client: Queryable,
  km: NoShortcutsKeyManager,
  initiativeId: string,
  dekRef: string,
  asOf: Date | null,
): Promise<Array<{ id: string; handle: string; usernameEnc: Buffer | null; sealedName: () => Promise<SealedName | null>; isOrganizer: boolean; isCoOrganizer: boolean; meta: OrganizingMeta }>> {
  const { rows } = await client.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; is_organizer: boolean; is_co_organizer: boolean; organizing_meta_enc: Buffer | null }>(
    `select id, handle, username_enc, username_sealed, username_hash_enc, is_organizer, (co_organizer_state = 'accepted') as is_co_organizer, organizing_meta_enc from participants
      where initiative_id = $1 and ($2::timestamptz is null or joined_at < $2)`,
    [initiativeId, asOf],
  );
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      handle: r.handle,
      usernameEnc: r.username_enc,
      sealedName: () => sealedNameOf(km, dekRef, r.handle, r.username_sealed, r.username_hash_enc),
      isOrganizer: r.is_organizer,
      isCoOrganizer: r.is_co_organizer,
      meta: await decodeOrganizingMeta(km, dekRef, r.organizing_meta_enc).catch(() => ({})),
    })),
  );
}

export async function readOwnMeta(client: Queryable, km: NoShortcutsKeyManager, participantId: string, dekRef: string): Promise<OrganizingMeta> {
  const { rows } = await client.query<{ organizing_meta_enc: Buffer | null }>('select organizing_meta_enc from participants where id = $1', [participantId]);
  return decodeOrganizingMeta(km, dekRef, rows[0]?.organizing_meta_enc ?? null);
}

export async function writeOwnMeta(client: Queryable, km: NoShortcutsKeyManager, participantId: string, dekRef: string, meta: OrganizingMeta): Promise<void> {
  const enc = await km.wrapDek(dekRef, JSON.stringify(meta));
  await client.query('update participants set organizing_meta_enc = $2 where id = $1', [participantId, enc]);
}
