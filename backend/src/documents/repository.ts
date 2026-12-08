// Documents and suggested edits, stored encrypted with the group's content key, as plain text or as text
// sealed in the browser.
import type { Pool, PoolClient } from 'pg';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import { decryptUsername, sealedNameOf, type SealedName } from '../participants/username.js';
import { quoteDocumentTitleSealed } from './announcementTitle.js';

type Queryable = Pool | PoolClient;

export type DocumentKeyManager = Pick<ApiKeyManager, 'wrapDek'> & Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export type SuggestionStatus = 'open' | 'accepted' | 'dismissed';

export interface DocumentSummary {
  id: string;
  title: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  openSuggestionCount?: number;
  verifiedOnly: boolean;
  textSealed?: true;
}

export interface Document extends DocumentSummary {
  initiativeId: string;
  body: string;
}

export interface DocumentSuggestion {
  id: string;
  documentId: string;
  suggesterUsername: string | null;
  suggesterName: SealedName | null;
  suggesterHandle: string | null;
  proposedBody: string;
  baseBody: string | null;
  note: string | null;
  baseVersion: number;
  status: SuggestionStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  textSealed?: true;
  authorKey?: string;
  frankingTags?: { proposal: string; base?: string; note?: string };
}

async function safeUnwrap(km: DocumentKeyManager, dekRef: string, enc: Buffer, fallback: string): Promise<string> {
  try {
    return await km.unwrapDek(dekRef, enc);
  } catch {
    return fallback;
  }
}

async function contentDekRefForDocument(client: Queryable, documentId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from initiatives i join documents d on d.initiative_id = i.id where d.id = $1',
    [documentId],
  );
  return rows[0]?.content_dek_ref ?? null;
}

interface DocumentRow {
  id: string;
  initiative_id: string;
  title_enc: Buffer;
  body_enc: Buffer;
  version: number;
  created_at: Date;
  updated_at: Date;
  content_dek_ref: string;
  audience: 'all' | 'verified';
  text_sealed: boolean;
}

const DOCUMENT_SELECT = `d.id, d.initiative_id, d.title_enc, d.body_enc, d.version, d.created_at, d.updated_at, d.audience, d.text_sealed,
  i.content_dek_ref
  from documents d join initiatives i on i.id = d.initiative_id`;

async function toDocument(row: DocumentRow, km: DocumentKeyManager): Promise<Document> {
  const [title, body] = await Promise.all([
    safeUnwrap(km, row.content_dek_ref, row.title_enc, '[title unavailable]'),
    safeUnwrap(km, row.content_dek_ref, row.body_enc, '[content unavailable]'),
  ]);
  return {
    id: row.id,
    initiativeId: row.initiative_id,
    title,
    body,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedOnly: row.audience === 'verified',
    ...(row.text_sealed ? { textSealed: true as const } : {}),
  };
}

export async function createDocument(
  client: Queryable,
  params: { initiativeId: string; title: string; body: string; audience?: 'all' | 'verified'; textSealed?: boolean },
  km: DocumentKeyManager,
): Promise<Document> {
  const dekRes = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [
    params.initiativeId,
  ]);
  const dekRef = dekRes.rows[0]?.content_dek_ref;
  if (!dekRef) throw new Error('Cannot create document: initiative not found');
  const [titleEnc, bodyEnc] = await Promise.all([km.wrapDek(dekRef, params.title), km.wrapDek(dekRef, params.body)]);
  const { rows } = await client.query<{ id: string }>(
    'insert into documents (initiative_id, title_enc, body_enc, audience, text_sealed) values ($1, $2, $3, $4, $5) returning id',
    [params.initiativeId, titleEnc, bodyEnc, params.audience ?? 'all', params.textSealed === true],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('Failed to insert document');
  const doc = await getDocument(client, id, km);
  if (!doc) throw new Error('Failed to load inserted document');
  return doc;
}

export const MAX_DOCUMENTS_PER_INITIATIVE = 200;

// Lists titles only, never bodies. Documents shared only with verified members are listed only when asked
// for, and open suggestion counts likewise.
export async function listDocuments(
  client: Queryable,
  initiativeId: string,
  km: DocumentKeyManager,
  includeSuggestionCounts = false,
  includeVerified = false,
): Promise<DocumentSummary[]> {
  const countExpr = includeSuggestionCounts
    ? `(select count(*)::int from document_suggestions s where s.document_id = d.id and s.status = 'open')`
    : '0';
  const { rows } = await client.query<{
    id: string;
    title_enc: Buffer;
    version: number;
    created_at: Date;
    updated_at: Date;
    content_dek_ref: string;
    open_suggestion_count: number;
    audience: 'all' | 'verified';
    text_sealed: boolean;
  }>(
    `select d.id, d.title_enc, d.version, d.created_at, d.updated_at, d.audience, d.text_sealed,
       i.content_dek_ref, ${countExpr} as open_suggestion_count
     from documents d join initiatives i on i.id = d.initiative_id
     where d.initiative_id = $1 and (d.audience = 'all' or $3)
     order by d.created_at desc, d.id desc
     limit $2`,
    [initiativeId, MAX_DOCUMENTS_PER_INITIATIVE, includeVerified],
  );
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      title: await safeUnwrap(km, row.content_dek_ref, row.title_enc, '[title unavailable]'),
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      openSuggestionCount: row.open_suggestion_count,
      verifiedOnly: row.audience === 'verified',
      ...(row.text_sealed ? { textSealed: true as const } : {}),
    })),
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getDocument(client: Queryable, id: string, km: DocumentKeyManager): Promise<Document | null> {
  if (!UUID_RE.test(id)) return null;
  const { rows } = await client.query<DocumentRow>(`select ${DOCUMENT_SELECT} where d.id = $1`, [id]);
  const row = rows[0];
  return row ? await toDocument(row, km) : null;
}

// Replaces a document's body, and its title when given, only while it is still at the version the editor
// loaded. A document moves from plain to sealed only, never back.
export async function updateDocument(
  client: Queryable,
  id: string,
  body: string,
  km: DocumentKeyManager,
  expectedVersion: number,
  title?: string,
  sealing = false,
  textSealed = sealing,
): Promise<Document | null> {
  if (!UUID_RE.test(id)) return null;
  if (sealing && title === undefined) throw new Error('a document is sealed with its title');
  const dekRef = await contentDekRefForDocument(client, id);
  if (!dekRef) return null;
  const [bodyEnc, titleEnc] = await Promise.all([
    km.wrapDek(dekRef, body),
    title === undefined ? Promise.resolve(null) : km.wrapDek(dekRef, title),
  ]);
  const result = await client.query(
    `update documents
        set body_enc = $2,
            title_enc = coalesce($4, title_enc),
            text_sealed = text_sealed or $5,
            version = version + 1,
            updated_at = now()
      where id = $1 and version = $3 and (not text_sealed or $6)`,
    [id, bodyEnc, expectedVersion, titleEnc, sealing, textSealed],
  );
  if ((result.rowCount ?? 0) === 0) return null;
  if (sealing) {
    const { rows } = await client.query<{ initiative_id: string }>('select initiative_id from documents where id = $1', [id]);
    await quoteDocumentTitleSealed(client, rows[0]!.initiative_id, km, dekRef, id, title!);
  }
  return getDocument(client, id, km);
}

// Deletes a document for good, and its suggestions with it.
export async function deleteDocument(client: Queryable, id: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const result = await client.query('delete from documents where id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function countDocuments(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>('select count(*) as count from documents where initiative_id = $1', [
    initiativeId,
  ]);
  return Number(rows[0]?.count ?? 0);
}

// Only open suggestions are stored: at most 300 per document, and 20 per member per document.
export const MAX_OPEN_SUGGESTIONS_PER_DOCUMENT = 300;
export const MAX_OPEN_SUGGESTIONS_PER_MEMBER_PER_DOCUMENT = 20;

export async function countOpenSuggestions(
  client: Queryable,
  documentId: string,
  participantId: string | null = null,
): Promise<{ total: number; own: number }> {
  if (!UUID_RE.test(documentId)) return { total: 0, own: 0 };
  const { rows } = await client.query<{ total: number; own: number }>(
    `select count(*)::int as total,
            count(*) filter (where suggester_participant_id = $2)::int as own
       from document_suggestions where document_id = $1 and status = 'open'`,
    [documentId, participantId],
  );
  return { total: rows[0]?.total ?? 0, own: rows[0]?.own ?? 0 };
}

interface SuggestionRow {
  id: string;
  document_id: string;
  suggester_username_enc: Buffer | null;
  suggester_username_sealed: Buffer | null;
  suggester_username_hash_enc: Buffer | null;
  suggester_handle: string | null;
  proposed_body_enc: Buffer;
  note_enc: Buffer | null;
  base_body_enc: Buffer | null;
  base_version: number;
  status: SuggestionStatus;
  created_at: Date;
  resolved_at: Date | null;
  content_dek_ref: string;
  text_sealed: boolean;
  author_key_enc: Buffer | null;
  franking_tags_enc: Buffer | null;
}

const SUGGESTION_SELECT = `s.id, s.document_id, s.proposed_body_enc, s.note_enc, s.base_body_enc, s.base_version, s.status, s.created_at, s.resolved_at, s.text_sealed,
  s.author_key_enc, s.franking_tags_enc,
  p.username_enc as suggester_username_enc,
  p.username_sealed as suggester_username_sealed,
  p.username_hash_enc as suggester_username_hash_enc,
  p.handle as suggester_handle,
  i.content_dek_ref
  from document_suggestions s
  join initiatives i on i.id = s.initiative_id
  left join participants p on p.id = s.suggester_participant_id`;

async function toSuggestion(row: SuggestionRow, km: DocumentKeyManager): Promise<DocumentSuggestion> {
  const [proposedBody, note, baseBody, suggesterUsername, authorKey, frankingTags] = await Promise.all([
    safeUnwrap(km, row.content_dek_ref, row.proposed_body_enc, '[content unavailable]'),
    row.note_enc ? safeUnwrap(km, row.content_dek_ref, row.note_enc, '[content unavailable]') : Promise.resolve(null),
    row.base_body_enc ? safeUnwrap(km, row.content_dek_ref, row.base_body_enc, '[content unavailable]') : Promise.resolve(null),
    decryptUsername(km, row.content_dek_ref, row.suggester_username_enc),
    row.author_key_enc ? km.unwrapDek(row.content_dek_ref, row.author_key_enc).catch(() => null) : Promise.resolve(null),
    row.franking_tags_enc
      ? km.unwrapDek(row.content_dek_ref, row.franking_tags_enc).then((raw) => JSON.parse(raw) as { proposal: string; base?: string; note?: string }).catch(() => ({ proposal: '' }))
      : Promise.resolve(null),
  ]);
  return {
    id: row.id,
    documentId: row.document_id,
    suggesterUsername,
    suggesterName: await sealedNameOf(km, row.content_dek_ref, row.suggester_handle, row.suggester_username_sealed, row.suggester_username_hash_enc),
    suggesterHandle: row.suggester_handle,
    proposedBody,
    baseBody,
    note,
    baseVersion: row.base_version,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    ...(row.text_sealed ? { textSealed: true as const } : {}),
    ...(authorKey ? { authorKey } : {}),
    ...(row.text_sealed && frankingTags ? { frankingTags } : {}),
  };
}

export async function createSuggestion(
  client: Queryable,
  params: {
    documentId: string;
    initiativeId: string;
    suggesterParticipantId: string | null;
    proposedBody: string;
    baseBody: string | null;
    note: string | null;
    baseVersion: number;
    textSealed?: boolean;
    authorKey?: string;
  },
  km: DocumentKeyManager,
): Promise<DocumentSuggestion> {
  const dekRes = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [
    params.initiativeId,
  ]);
  const dekRef = dekRes.rows[0]?.content_dek_ref;
  if (!dekRef) throw new Error('Cannot create suggestion: initiative not found');
  const [proposedEnc, noteEnc, baseEnc, authorKeyEnc] = await Promise.all([
    km.wrapDek(dekRef, params.proposedBody),
    params.note === null ? Promise.resolve(null) : km.wrapDek(dekRef, params.note),
    params.baseBody === null ? Promise.resolve(null) : km.wrapDek(dekRef, params.baseBody),
    params.authorKey === undefined ? Promise.resolve(null) : km.wrapDek(dekRef, params.authorKey),
  ]);
  const { rows } = await client.query<{ id: string }>(
    `insert into document_suggestions (document_id, initiative_id, suggester_participant_id, proposed_body_enc, note_enc, base_version, base_body_enc, text_sealed, author_key_enc)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [params.documentId, params.initiativeId, params.suggesterParticipantId, proposedEnc, noteEnc, params.baseVersion, baseEnc, params.textSealed === true, authorKeyEnc],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('Failed to insert suggestion');
  const created = await getSuggestion(client, id, km);
  if (!created) throw new Error('Failed to load inserted suggestion');
  return created;
}

export async function getSuggestion(client: Queryable, id: string, km: DocumentKeyManager): Promise<DocumentSuggestion | null> {
  if (!UUID_RE.test(id)) return null;
  const { rows } = await client.query<SuggestionRow>(`select ${SUGGESTION_SELECT} where s.id = $1`, [id]);
  const row = rows[0];
  return row ? await toSuggestion(row, km) : null;
}

export const SUGGESTIONS_PAGE = 25;

// A page of a document's suggestions. When given a member, only that member's own are read, in the query
// itself.
export async function listSuggestionsForDocument(
  client: Queryable,
  documentId: string,
  km: DocumentKeyManager,
  onlyParticipantId: string | null = null,
  opts?: { limit?: number; after?: { createdAt: string; id: string } },
): Promise<{ suggestions: DocumentSuggestion[]; hasMore: boolean; cursor: string | null; total: number }> {
  if (!UUID_RE.test(documentId)) return { suggestions: [], hasMore: false, cursor: null, total: 0 };
  const limit = Math.min(Math.max(1, opts?.limit ?? SUGGESTIONS_PAGE), 100);
  const params: unknown[] = [documentId, limit];
  let scope = '';
  if (onlyParticipantId) {
    scope = 'and s.suggester_participant_id = $3';
    params.push(onlyParticipantId);
  }
  let keyset = '';
  if (opts?.after && UUID_RE.test(opts.after.id)) {
    const n = params.length + 1;
    keyset = `and (s.created_at > $${n} or (s.created_at = $${n} and s.id > $${n + 1})) and s.id <> $${n + 1}`;
    params.push(opts.after.createdAt, opts.after.id);
  }
  const { rows } = await client.query<SuggestionRow & { total: string }>(
    `select count(*) over () as total, ${SUGGESTION_SELECT}
       where s.document_id = $1 ${scope} ${keyset}
       order by s.created_at asc, s.id asc
       limit $2`,
    params,
  );
  const suggestions = await Promise.all(rows.map((row) => toSuggestion(row, km)));
  const last = rows[rows.length - 1];
  const hasMore = rows.length >= limit;
  return {
    suggestions,
    hasMore,
    cursor: hasMore && last ? `${last.created_at.toISOString()}|${last.id}` : null,
    total: Number(rows[0]?.total ?? 0),
  };
}

// Resolving a suggestion, accepted or dismissed, deletes it.
export async function resolveSuggestion(client: Queryable, id: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const result = await client.query(`delete from document_suggestions where id = $1 and status = 'open'`, [id]);
  return (result.rowCount ?? 0) > 0;
}
