// Search decrypts and scans a bounded batch of rows per request, newest first. There is no search index
// over what members write, and the term is never stored.
import type { PostAudience } from '../posts/repository.js';
import type { Pool } from 'pg';
import { SEALED_TEXT } from '../posts/sealedText.js';

export const SEARCH_BATCH = 2000;
export const SEARCH_MAX_MATCHES = 40;
export const SEARCH_MIN_QUERY = 2;
export const SEARCH_MAX_QUERY = 100;
const SNIPPET_RADIUS = 60;
export const SEARCH_MAX_SEALED = 250;
export const SEARCH_MAX_SEALED_CHARS = 1_500_000;

export interface SearchCursor {
  createdAt: string;
  id: string;
}

export interface SearchMatch {
  id: string;
  createdAt: string;
  field: 'content' | 'question' | 'option' | 'title' | 'body';
  snippet: string;
}

export interface PlainText {
  id: string;
  createdAt: string;
  field: SearchMatch['field'];
  text: string;
}

function plainOrMatched(
  query: string | null,
  out: { matches: SearchMatch[]; plain: PlainText[] },
  hit: { id: string; createdAt: string; field: SearchMatch['field'] },
  text: string | null | undefined,
): boolean {
  if (!text) return false;
  if (query === null) {
    out.plain.push({ ...hit, text });
    return false;
  }
  if (!matchesNeedle(text, query)) return false;
  out.matches.push({ ...hit, snippet: snippetAround(text, query) });
  return true;
}

export interface SearchPage {
  matches: SearchMatch[];
  plain?: PlainText[];
  scanned: number;
  scannedBackTo: string | null;
  cursor: SearchCursor | null;
  sealed?: Array<{
    id: string;
    createdAt: string;
    contentSealed: string;
    authorType: 'organizer' | 'participant';
    authorHandle: string | null;
    frankingTag: string | null;
    authorKey: string | null;
    historySealed?: true;
    field?: 'question';
    strikeEvent?: string;
    meetingEvent?: string;
    testEvent?: string;
    optionsSealed?: string[];
    optionTags?: string[];
    titleSealed?: string;
    verifiedOnly?: boolean;
  }>;
}

export function normaliseForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

// A match comes back as a short window of text around the term, never the whole text.
export function snippetAround(text: string, needle: string): string {
  const at = normaliseForSearch(text).indexOf(normaliseForSearch(needle));
  if (at < 0) return text.slice(0, SNIPPET_RADIUS * 2);
  const from = Math.max(0, at - SNIPPET_RADIUS);
  const to = Math.min(text.length, at + needle.length + SNIPPET_RADIUS);
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
}

export function matchesNeedle(text: string | null, needle: string): boolean {
  return text != null && normaliseForSearch(text).includes(normaliseForSearch(needle));
}

type DecryptContent = (blob: Buffer) => Promise<string>;

async function readField(decrypt: DecryptContent, blob: Buffer | null): Promise<string | null> {
  if (!blob) return null;
  try {
    return await decrypt(blob);
  } catch {
    return null;
  }
}

interface PostSearchRow {
  id: string;
  created_at: Date;
  content_enc: Buffer | null;
  question_enc: Buffer | null;
  options_enc: Buffer | null;
  meta_enc: Buffer | null;
  author_type: 'organizer' | 'participant';
  author_handle: string | null;
}

const SEALED_FORM = new RegExp(SEALED_TEXT);

type RecordBadge = { strikeEvent?: string; meetingEvent?: string; testEvent?: string };

async function sealedKind(
  decrypt: DecryptContent,
  row: PostSearchRow,
  content: string | null,
  question: string | null,
): Promise<{ kind: 'message' | 'open-poll' | 'closed-poll'; frankingTag: string | null; authorKey: string | null; historySealed: boolean; optionTags: string[] | null; record: RecordBadge } | null> {
  const text = question ?? content;
  if (text === null || !SEALED_FORM.test(text)) return null;
  const meta = await readField(decrypt, row.meta_enc);
  if (!meta) return null;
  try {
    const parsed = JSON.parse(meta) as { textSealed?: unknown; pollResult?: unknown; frankingTag?: unknown; authorKey?: unknown; historySealed?: unknown; optionTags?: unknown; strikeEvent?: unknown; meetingEvent?: unknown; testEvent?: unknown };
    if (parsed.textSealed !== true) return null;
    const historySealed = parsed.historySealed === true;
    const frankingTag = typeof parsed.frankingTag === 'string' ? parsed.frankingTag : null;
    const authorKey = typeof parsed.authorKey === 'string' ? parsed.authorKey : null;
    const optionTags = historySealed && Array.isArray(parsed.optionTags) && parsed.optionTags.every((t) => typeof t === 'string') ? (parsed.optionTags as string[]) : null;
    const record: RecordBadge = {};
    for (const key of ['strikeEvent', 'meetingEvent', 'testEvent'] as const) {
      const value = parsed[key];
      if (typeof value === 'string') record[key] = value;
    }
    if (question !== null) return { kind: 'open-poll', frankingTag, authorKey, historySealed, optionTags, record };
    return { kind: parsed.pollResult ? 'closed-poll' : 'message', frankingTag, authorKey, historySealed, optionTags, record };
  } catch {
    return null;
  }
}

// Scans one channel, skipping withheld posts. End-to-end encrypted text goes back as stored, unmatched,
// for the member's app to open and match itself.
export async function searchPosts(
  db: Pool,
  params: {
    initiativeId: string;
    audience: PostAudience;
    query: string | null;
    cursor: SearchCursor | null;
    batch?: number;
    maxSealed?: number;
    maxSealedChars?: number;
  },
  decrypt: DecryptContent,
): Promise<SearchPage> {
  const batch = params.batch ?? SEARCH_BATCH;
  const maxSealed = params.maxSealed ?? SEARCH_MAX_SEALED;
  const maxSealedChars = params.maxSealedChars ?? SEARCH_MAX_SEALED_CHARS;
  const sealed: NonNullable<SearchPage['sealed']> = [];
  let sealedChars = 0;
  const plain: PlainText[] = [];
  const values: unknown[] = [params.initiativeId, params.audience, batch];
  let keyset = '';
  if (params.cursor) {
    keyset = 'and (p.created_at < $4 or (p.created_at = $4 and p.id < $5))';
    values.push(params.cursor.createdAt, params.cursor.id);
  }
  const { rows } = await db.query<PostSearchRow>(
    `select p.id, p.created_at, p.content_enc, p.question_enc, p.options_enc, p.meta_enc, p.author_type,
            case when p.author_type = 'participant' then pa.handle end as author_handle
       from posts p
       left join participants pa on pa.id = p.author_participant_id
      where p.initiative_id = $1 and p.audience = $2 and p.withheld_at is null ${keyset}
      order by p.created_at desc, p.id desc
      limit $3`,
    values,
  );

  const matches: SearchMatch[] = [];
  let scanned = 0;
  for (const row of rows) {
    if (matches.length >= SEARCH_MAX_MATCHES || sealed.length + plain.length >= maxSealed || sealedChars >= maxSealedChars) break;
    scanned += 1;
    const [content, question, options] = await Promise.all([
      readField(decrypt, row.content_enc),
      readField(decrypt, row.question_enc),
      readField(decrypt, row.options_enc),
    ]);
    const createdAt = row.created_at.toISOString();
    const author = { authorType: row.author_type, authorHandle: row.author_handle };
    const found = await sealedKind(decrypt, row, content, question);
    const kind = found?.kind ?? null;
    const stored = { ...author, frankingTag: found?.frankingTag ?? null, authorKey: found?.authorKey ?? null, ...(found?.historySealed ? { historySealed: true as const } : {}), ...(found?.record ?? {}) };
    if (kind === 'message' || kind === 'closed-poll') {
      sealed.push({ id: row.id, createdAt, contentSealed: content!, ...stored, ...(kind === 'closed-poll' ? { field: 'question' as const } : {}) });
      sealedChars += content!.length;
      continue;
    }
    if (kind === 'open-poll') {
      const optionsSealed = options ? parseOptions(options) : [];
      sealed.push({ id: row.id, createdAt, contentSealed: question!, ...stored, field: 'question', optionsSealed, ...(found?.optionTags ? { optionTags: found.optionTags } : {}) });
      sealedChars += question!.length + optionsSealed.reduce((n, o) => n + o.length, 0);
      continue;
    }
    const matchable = matchableContent(content);
    const out = { matches, plain };
    const before = plain.length;
    if (plainOrMatched(params.query, out, { id: row.id, createdAt, field: 'content' }, matchable)) continue;
    if (plainOrMatched(params.query, out, { id: row.id, createdAt, field: 'question' }, question)) continue;
    if (options) {
      for (const option of parseOptions(options)) if (plainOrMatched(params.query, out, { id: row.id, createdAt, field: 'option' }, option)) break;
    }
    for (const p of plain.slice(before)) sealedChars += p.text.length;
  }

  const last = rows[scanned - 1];
  const exhausted = rows.length < batch && scanned === rows.length;
  return {
    matches,
    scanned,
    scannedBackTo: last ? last.created_at.toISOString() : null,
    cursor: exhausted || !last ? null : { createdAt: last.created_at.toISOString(), id: last.id },
    ...(sealed.length > 0 ? { sealed } : {}),
    ...(plain.length > 0 ? { plain } : {}),
  };
}

function parseOptions(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((o): o is string => typeof o === 'string');
  } catch {
    return [];
  }
}

const DOCUMENT_SHARED = 'New document shared: ';
function matchableContent(content: string | null): string | null {
  if (content === null || !content.startsWith(DOCUMENT_SHARED)) return content;
  return new RegExp(SEALED_TEXT).test(content.slice(DOCUMENT_SHARED.length)) ? 'New document shared' : content;
}

// Scans the group's documents, including those shared only with verified members for their readers alone.
// End-to-end encrypted documents go back as stored, for the app to match.
export async function searchDocuments(
  db: Pool,
  params: { initiativeId: string; query: string | null; includeVerified: boolean; cursor?: SearchCursor | null },
  decrypt: DecryptContent,
  opts?: { maxSealed?: number; maxSealedChars?: number },
): Promise<SearchPage> {
  const maxSealed = opts?.maxSealed ?? SEARCH_MAX_SEALED;
  const maxSealedChars = opts?.maxSealedChars ?? SEARCH_MAX_SEALED_CHARS;
  const values: unknown[] = [params.initiativeId, params.includeVerified];
  let keyset = '';
  if (params.cursor) {
    keyset = 'and (created_at < $3 or (created_at = $3 and id < $4))';
    values.push(params.cursor.createdAt, params.cursor.id);
  }
  const { rows } = await db.query<{ id: string; created_at: Date; title_enc: Buffer | null; body_enc: Buffer | null; text_sealed: boolean; audience: string }>(
    `select id, created_at, title_enc, body_enc, text_sealed, audience from documents
      where initiative_id = $1 and (audience = 'all' or $2) ${keyset} order by created_at desc, id desc`,
    values,
  );
  const sealed: NonNullable<SearchPage['sealed']> = [];
  let sealedChars = 0;
  const matches: SearchMatch[] = [];
  const plain: PlainText[] = [];
  let scanned = 0;
  for (const row of rows) {
    if (matches.length >= SEARCH_MAX_MATCHES || sealed.length + plain.length >= maxSealed || sealedChars >= maxSealedChars) break;
    scanned += 1;
    const [title, body] = await Promise.all([readField(decrypt, row.title_enc), readField(decrypt, row.body_enc)]);
    const createdAt = row.created_at.toISOString();
    if (row.text_sealed) {
      sealed.push({
        id: row.id, createdAt, contentSealed: body ?? '', titleSealed: title ?? '', verifiedOnly: row.audience === 'verified',
        authorType: 'organizer', authorHandle: null, frankingTag: null, authorKey: null,
      });
      sealedChars += (body ?? '').length + (title ?? '').length;
      continue;
    }
    const out = { matches, plain };
    if (!plainOrMatched(params.query, out, { id: row.id, createdAt, field: 'title' }, title)) {
      plainOrMatched(params.query, out, { id: row.id, createdAt, field: 'body' }, body);
    }
    if (params.query === null) sealedChars += (title ?? '').length + (body ?? '').length;
  }
  const last = scanned < rows.length ? rows[scanned - 1] : undefined;
  return {
    matches,
    scanned,
    scannedBackTo: last ? last.created_at.toISOString() : null,
    cursor: last ? { createdAt: last.created_at.toISOString(), id: last.id } : null,
    ...(sealed.length > 0 ? { sealed } : {}),
    ...(plain.length > 0 ? { plain } : {}),
  };
}

// Scans one member's conversation with the organizing team. The route decides who may: that member, or
// one of the organizers.
export async function searchTeamThread(
  db: Pool,
  params: { initiativeId: string; memberId: string; memberLink: string | null; query: string | null; cursor: SearchCursor | null; batch?: number },
  decrypt: DecryptContent,
): Promise<SearchPage> {
  const batch = params.batch ?? SEARCH_BATCH;
  const values: unknown[] = [params.initiativeId, params.memberId, batch, params.memberLink];
  let keyset = '';
  if (params.cursor) {
    keyset = 'and (m.created_at < $5 or (m.created_at = $5 and m.id < $6))';
    values.push(params.cursor.createdAt, params.cursor.id);
  }
  const { rows } = await db.query<{ id: string; created_at: Date; body_enc: Buffer; body_sealed: boolean; franking_tag_enc: Buffer | null; author_handle: string }>(
    `select m.id, m.created_at, m.body_enc, m.body_sealed, m.franking_tag_enc, a.handle as author_handle
       from team_messages m join participants a on a.id = coalesce(m.author_id, $2::uuid)
      where m.initiative_id = $1 and (m.member_id = $2 or m.member_link = $4) ${keyset}
      order by m.created_at desc, m.id desc
      limit $3`,
    values,
  );
  const matches: SearchMatch[] = [];
  const sealed: NonNullable<SearchPage['sealed']> = [];
  const plain: PlainText[] = [];
  let scanned = 0;
  for (const row of rows) {
    if (matches.length >= SEARCH_MAX_MATCHES) break;
    scanned += 1;
    const body = await readField(decrypt, row.body_enc);
    if (row.body_sealed) {
      const frankingTag = row.franking_tag_enc ? ((await readField(decrypt, row.franking_tag_enc)) ?? '') : null;
      sealed.push({ id: row.id, createdAt: row.created_at.toISOString(), contentSealed: body!, authorType: 'participant', authorHandle: row.author_handle, frankingTag, authorKey: null });
      continue;
    }
    plainOrMatched(params.query, { matches, plain }, { id: row.id, createdAt: row.created_at.toISOString(), field: 'content' }, body);
  }
  const last = rows[scanned - 1];
  const exhausted = rows.length < batch && scanned === rows.length;
  return {
    matches,
    ...(sealed.length > 0 ? { sealed } : {}),
    ...(plain.length > 0 ? { plain } : {}),
    scanned,
    scannedBackTo: last ? last.created_at.toISOString() : null,
    cursor: exhausted || !last ? null : { createdAt: last.created_at.toISOString(), id: last.id },
  };
}

// Scans one support conversation: a member's own, which the member's route takes from their session, or
// the one an operator has open in the operator console, named by its handle. There is no search across
// conversations.
export async function searchSupportThread(
  db: Pool,
  params: { handle: string; query: string; cursor: SearchCursor | null; batch?: number },
  decrypt: DecryptContent,
): Promise<SearchPage> {
  const batch = params.batch ?? SEARCH_BATCH;
  const values: unknown[] = [params.handle, batch];
  let keyset = '';
  if (params.cursor) {
    keyset = 'and (m.created_at < $3 or (m.created_at = $3 and m.id < $4))';
    values.push(params.cursor.createdAt, params.cursor.id);
  }
  const { rows } = await db.query<{ id: string; created_at: Date; body_enc: Buffer }>(
    `select m.id, m.created_at, m.body_enc from support_messages m
      where m.handle = $1 ${keyset}
      order by m.created_at desc, m.id desc
      limit $2`,
    values,
  );
  const matches: SearchMatch[] = [];
  let scanned = 0;
  for (const row of rows) {
    if (matches.length >= SEARCH_MAX_MATCHES) break;
    scanned += 1;
    const body = await readField(decrypt, row.body_enc);
    if (matchesNeedle(body, params.query)) {
      matches.push({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        field: 'content',
        snippet: snippetAround(body!, params.query),
      });
    }
  }
  const last = rows[scanned - 1];
  const exhausted = rows.length < batch && scanned === rows.length;
  return {
    matches,
    scanned,
    scannedBackTo: last ? last.created_at.toISOString() : null,
    cursor: exhausted || !last ? null : { createdAt: last.created_at.toISOString(), id: last.id },
  };
}
