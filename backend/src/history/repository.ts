// The group's own fields that an organizing-team app can re-seal: the description, event details, area
// names, a structure test's action, shift notes and shared bookmark names, read plain, and the write of
// each sealed form.
import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { decodeInitiativeDetailMetaStrict, updateInitiativeDescription, type InitiativeArea } from '../initiatives/repository.js';
import { readVerifiedEvents, writeVerifiedEvent, type VerifiedEventKind, type VerifiedEventState, type VerifiedTimedEvent } from '../verified/repository.js';

type Queryable = Pool | PoolClient;

export type HistoryFieldKind =
  | 'description'
  | 'strike-details'
  | 'meeting-details'
  | 'area-name'
  | 'test-action'
  | 'shift-note'
  | 'verified-strike-details'
  | 'verified-meeting-details'
  | 'verified-test-action'
  | 'record-shift-note'
  | 'bookmark-name';

export const FIELD_PURPOSE: Record<HistoryFieldKind, string> = {
  description: 'initiative-description',
  'strike-details': 'strike-details',
  'meeting-details': 'meeting-details',
  'area-name': 'area-name',
  'test-action': 'test-action',
  'shift-note': 'shift-note',
  'verified-strike-details': 'strike-details',
  'verified-meeting-details': 'meeting-details',
  'verified-test-action': 'test-action',
  'record-shift-note': 'shift-note',
  'bookmark-name': 'bookmark-name',
};

export interface PlainFieldForHistory {
  kind: HistoryFieldKind;
  id: string;
  channel: 'all' | 'leads' | 'verified';
  purpose: string;
  place?: string;
  text: string;
  digest: string;
}

export function fieldDigest(kind: HistoryFieldKind, id: string, text: string): string {
  return createHash('sha256').update(JSON.stringify([kind, id, text]), 'utf8').digest('base64url');
}

const field = (kind: HistoryFieldKind, id: string, channel: 'all' | 'leads' | 'verified', text: string, place?: string): PlainFieldForHistory => ({
  kind,
  id,
  channel,
  purpose: FIELD_PURPOSE[kind],
  ...(place !== undefined ? { place } : {}),
  text,
  digest: fieldDigest(kind, id, text),
});

interface Keys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}

// Lists every field still plain, each with a SHA-256 digest of its kind, ID and text. A field that cannot
// be decrypted is left out.
export async function plainFieldsForHistory(db: Queryable, initiativeId: string, km: Keys): Promise<PlainFieldForHistory[]> {
  const { rows } = await db.query<{
    content_dek_ref: string;
    description_enc: Buffer | null;
    description_sealed: boolean;
    strike_details_enc: Buffer | null;
    meeting_details_enc: Buffer | null;
    detail_meta_enc: Buffer | null;
    majority_test_enc: Buffer | null;
  }>(
    `select content_dek_ref, description_enc, description_sealed, strike_details_enc, meeting_details_enc, detail_meta_enc, majority_test_enc
       from initiatives where id = $1`,
    [initiativeId],
  );
  const row = rows[0];
  if (!row) return [];
  const dek = row.content_dek_ref;
  const out: PlainFieldForHistory[] = [];
  const text = async (enc: Buffer | null) => (enc ? (await km.unwrapDek(dek, enc).catch(() => '')).trim() : '');
  const json = async <T>(enc: Buffer): Promise<T | null> => km.unwrapDek(dek, enc).then((raw) => JSON.parse(raw) as T).catch(() => null);
  if (!row.description_sealed) {
    const t = await text(row.description_enc);
    if (t) out.push(field('description', initiativeId, 'all', t));
  }
  const meta = await decodeInitiativeDetailMetaStrict(km, dek, row.detail_meta_enc);
  if (!meta.strikeDetailsSealed) {
    const t = await text(row.strike_details_enc);
    if (t) out.push(field('strike-details', initiativeId, 'all', t));
  }
  if (!meta.meetingDetailsSealed) {
    const t = await text(row.meeting_details_enc);
    if (t) out.push(field('meeting-details', initiativeId, 'all', t));
  }
  for (const area of (meta.areas ?? []) as InitiativeArea[]) {
    if (!area.nameSealed && area.name.trim()) out.push(field('area-name', area.id, 'all', area.name));
  }
  if (row.majority_test_enc) {
    const test = await json<{ action: string; actionSealed?: true }>(row.majority_test_enc);
    if (test && !test.actionSealed && test.action?.trim()) out.push(field('test-action', initiativeId, 'all', test.action));
  }
  const { rows: shifts } = await db.query<{ id: string; scope: 'group' | 'verified'; shift_enc: Buffer }>(
    'select id, scope, shift_enc from strike_shifts where initiative_id = $1 order by id',
    [initiativeId],
  );
  for (const s of shifts) {
    const shift = await json<{ note?: string | null; noteSealed?: true }>(s.shift_enc);
    if (shift?.note && !shift.noteSealed) out.push(field('shift-note', s.id, s.scope === 'verified' ? 'verified' : 'all', shift.note));
  }
  const { rows: records } = await db.query<{ id: string; audience: string; meta_enc: Buffer }>(
    'select id, audience, meta_enc from posts where initiative_id = $1 and meta_enc is not null order by created_at, id',
    [initiativeId],
  );
  for (const r of records) {
    const meta = await json<{ finalTotals?: { shifts?: Array<{ note?: string | null; noteSealed?: boolean }> } | null }>(r.meta_enc);
    for (const [place, sh] of (meta?.finalTotals?.shifts ?? []).entries()) {
      if (sh.note && !sh.noteSealed) out.push(field('record-shift-note', `${r.id}:${place}`, r.audience === 'verified' ? 'verified' : 'all', sh.note));
    }
  }
  const { rows: shared } = await db.query<{ post_id: string; audience: string; name_enc: Buffer }>(
    `select b.post_id, p.audience, b.name_enc from post_bookmarks b join posts p on p.id = b.post_id
      where p.initiative_id = $1 and b.scope = 'global' and not b.name_sealed order by b.post_id`,
    [initiativeId],
  );
  for (const b of shared) {
    const name = await text(b.name_enc);
    const channel = b.audience === 'leads' ? 'leads' : b.audience === 'verified' ? 'verified' : 'all';
    if (name) out.push(field('bookmark-name', b.post_id, channel, name, b.post_id));
  }
  const events = await readVerifiedEvents(db, km, initiativeId, dek);
  for (const [kind, state] of events) {
    if (kind === 'test') {
      const test = state as { action: string; actionSealed?: true };
      if (!test.actionSealed && test.action.trim()) out.push(field('verified-test-action', initiativeId, 'verified', test.action));
    } else {
      const timed = state as VerifiedTimedEvent;
      if (timed.details && !timed.detailsSealed) out.push(field(kind === 'strike' ? 'verified-strike-details' : 'verified-meeting-details', initiativeId, 'verified', timed.details));
    }
  }
  return out;
}

// Replaces one field with the sealed form the app sent, encrypted at rest with the group's content key,
// and marks it sealed. The route has already checked it.
export async function sealFieldForHistory(client: PoolClient, initiativeId: string, km: Keys, item: { kind: HistoryFieldKind; id: string }, sealed: string): Promise<void> {
  const { rows } = await client.query<{ content_dek_ref: string; detail_meta_enc: Buffer | null; majority_test_enc: Buffer | null }>(
    'select content_dek_ref, detail_meta_enc, majority_test_enc from initiatives where id = $1',
    [initiativeId],
  );
  const dek = rows[0]!.content_dek_ref;
  switch (item.kind) {
    case 'description': {
      const done = await updateInitiativeDescription(client, initiativeId, sealed, km as never, { sealed: true });
      if (!done || typeof done === 'string') throw new Error(`could not seal the description: ${String(done)}`);
      return;
    }
    case 'strike-details':
    case 'meeting-details': {
      const meta = await decodeInitiativeDetailMetaStrict(km, dek, rows[0]!.detail_meta_enc);
      if (item.kind === 'strike-details') meta.strikeDetailsSealed = true;
      else meta.meetingDetailsSealed = true;
      const column = item.kind === 'strike-details' ? 'strike_details_enc' : 'meeting_details_enc';
      await client.query(`update initiatives set ${column} = $2, detail_meta_enc = $3 where id = $1`, [
        initiativeId,
        await km.wrapDek(dek, sealed),
        await km.wrapDek(dek, JSON.stringify(meta)),
      ]);
      return;
    }
    case 'area-name': {
      const meta = await decodeInitiativeDetailMetaStrict(km, dek, rows[0]!.detail_meta_enc);
      meta.areas = ((meta.areas ?? []) as InitiativeArea[]).map((a) => (a.id === item.id ? { ...a, name: sealed, nameSealed: true as const } : a));
      await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, await km.wrapDek(dek, JSON.stringify(meta))]);
      return;
    }
    case 'test-action': {
      const test = JSON.parse(await km.unwrapDek(dek, rows[0]!.majority_test_enc!)) as Record<string, unknown>;
      await client.query('update initiatives set majority_test_enc = $2 where id = $1', [
        initiativeId,
        await km.wrapDek(dek, JSON.stringify({ ...test, action: sealed, actionSealed: true })),
      ]);
      return;
    }
    case 'shift-note': {
      const { rows: shifts } = await client.query<{ shift_enc: Buffer }>('select shift_enc from strike_shifts where id = $1 and initiative_id = $2', [item.id, initiativeId]);
      const shift = JSON.parse(await km.unwrapDek(dek, shifts[0]!.shift_enc)) as Record<string, unknown>;
      await client.query('update strike_shifts set shift_enc = $2 where id = $1', [item.id, await km.wrapDek(dek, JSON.stringify({ ...shift, note: sealed, noteSealed: true }))]);
      return;
    }
    case 'bookmark-name': {
      await client.query(`update post_bookmarks set name_enc = $2, name_sealed = true where post_id = $1 and scope = 'global'`, [item.id, await km.wrapDek(dek, sealed)]);
      return;
    }
    case 'record-shift-note': {
      const [postId, placeText] = item.id.split(':');
      const place = Number(placeText);
      const { rows: posts } = await client.query<{ meta_enc: Buffer }>('select meta_enc from posts where id = $1 and initiative_id = $2', [postId, initiativeId]);
      const meta = JSON.parse(await km.unwrapDek(dek, posts[0]!.meta_enc)) as { finalTotals: { shifts: Array<Record<string, unknown>> } };
      meta.finalTotals.shifts[place] = { ...meta.finalTotals.shifts[place], note: sealed, noteSealed: true };
      await client.query('update posts set meta_enc = $2 where id = $1', [postId, await km.wrapDek(dek, JSON.stringify(meta))]);
      return;
    }
    case 'verified-strike-details':
    case 'verified-meeting-details':
    case 'verified-test-action': {
      const kind: VerifiedEventKind = item.kind === 'verified-strike-details' ? 'strike' : item.kind === 'verified-meeting-details' ? 'meeting' : 'test';
      const state = (await readVerifiedEvents(client, km, initiativeId, dek)).get(kind)!;
      const next: VerifiedEventState = kind === 'test' ? { ...(state as object), action: sealed, actionSealed: true } as VerifiedEventState : { ...(state as VerifiedTimedEvent), details: sealed, detailsSealed: true };
      await writeVerifiedEvent(client, km, initiativeId, kind, dek, next);
      return;
    }
  }
}
