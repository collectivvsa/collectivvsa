// Re-sealing the group's plain documents, and the announcements of deleted documents, by an
// organizing-team app. Documents carry no franking check.
import { writtenAfterSealing } from './sealedSince.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { SEALED_TEXT, sealedUnderOldKey } from '../posts/sealedText.js';
import { sealedLengthFor } from './routes.js';
import { plainSuggestionsForHistory } from './suggestionRoutes.js';
import { BODY_MAX, TITLE_MAX } from '../documents/routes.js';
import { MAX_OPEN_SUGGESTIONS_PER_DOCUMENT } from '../documents/repository.js';
import { DOCUMENT_SHARED_PREFIX, quoteDocumentTitleSealed } from '../documents/announcementTitle.js';

type Queryable = Pool | PoolClient;
interface Keys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}

const DOCUMENT_PLAIN = { title: TITLE_MAX, body: BODY_MAX } as const;

export interface PlainDocumentForHistory {
  id: string;
  channel: 'all' | 'verified';
  title: string;
  body: string;
  version: number;
  createdAt: string;
  digest: string;
  suggestions: Array<{ id: string; writerHandle: string; writerPublicKey: string; createdAt: string }>;
  held: boolean;
}

const documentDigest = (id: string, title: string, body: string, version: number) =>
  createHash('sha256').update(JSON.stringify([id, title, body, version]), 'utf8').digest('base64url');

// Lists plain documents with a digest of the title, body and version. A document with a plain suggestion
// that could not be sealed after it is held back and counted, not listed.
export async function plainDocumentsForHistory(db: Queryable, initiativeId: string, km: Keys, opts: { id?: string; before?: string | null } = {}): Promise<PlainDocumentForHistory[]> {
  const { rows } = await db.query<{ id: string; audience: string; title_enc: Buffer; body_enc: Buffer; version: number; created_at: Date; content_dek_ref: string }>(
    `select d.id, d.audience, d.title_enc, d.body_enc, d.version, d.created_at, i.content_dek_ref
       from documents d join initiatives i on i.id = d.initiative_id
      where d.initiative_id = $1 and not d.text_sealed
        and ($2::uuid is null or d.id = $2::uuid) and ($3::timestamptz is null or d.created_at < $3::timestamptz)
      order by d.created_at, d.id`,
    [initiativeId, opts.id ?? null, opts.before ?? null],
  );
  if (rows.length === 0) return [];
  const { rows: counts } = await db.query<{ document_id: string; n: number }>(
    `select document_id, count(*)::int as n from document_suggestions
      where initiative_id = $1 and not text_sealed and ($2::uuid is null or document_id = $2::uuid) group by document_id`,
    [initiativeId, opts.id ?? null],
  );
  const plainOn = new Map(counts.map((c) => [c.document_id, c.n]));
  const sealable = new Map<string, PlainDocumentForHistory['suggestions']>();
  if (plainOn.size > 0) {
    for (const s of await plainSuggestionsForHistory(db, initiativeId, km, { before: opts.before ?? null, documentId: opts.id, onPlainDocuments: true })) {
      const on = sealable.get(s.documentId) ?? [];
      on.push({ id: s.id, writerHandle: s.writerHandle, writerPublicKey: s.writerPublicKey, createdAt: s.createdAt });
      sealable.set(s.documentId, on);
    }
  }
  const out: PlainDocumentForHistory[] = [];
  for (const r of rows) {
    const texts = await Promise.all([km.unwrapDek(r.content_dek_ref, r.title_enc), km.unwrapDek(r.content_dek_ref, r.body_enc)]).catch(() => null);
    if (!texts) continue;
    const [title, body] = texts;
    const suggestions = sealable.get(r.id) ?? [];
    out.push({
      id: r.id, channel: r.audience === 'verified' ? 'verified' : 'all', title, body, version: r.version,
      createdAt: r.created_at.toISOString(), digest: documentDigest(r.id, title, body, r.version),
      suggestions, held: (plainOn.get(r.id) ?? 0) > suggestions.length,
    });
  }
  return out;
}

// Announcements of deleted documents that still quote the title plain, written before the moment and not
// withheld.
export interface PlainAnnouncementForHistory {
  id: string;
  channel: 'all' | 'verified';
  title: string;
  createdAt: string;
  digest: string;
}

export async function plainAnnouncementsForHistory(db: Queryable, initiativeId: string, km: Keys, opts: { id?: string; before?: string | null } = {}): Promise<PlainAnnouncementForHistory[]> {
  const { rows } = await db.query<{ id: string; audience: string; content_enc: Buffer | null; meta_enc: Buffer; created_at: Date; content_dek_ref: string }>(
    `select p.id, p.audience, p.content_enc, p.meta_enc, p.created_at, i.content_dek_ref
       from posts p join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.meta_enc is not null and p.author_type = 'organizer' and p.type = 'update'
        and p.withheld_at is null
        and ($2::uuid is null or p.id = $2::uuid) and ($3::timestamptz is null or p.created_at < $3::timestamptz)
      order by p.created_at, p.id`,
    [initiativeId, opts.id ?? null, opts.before ?? null],
  );
  if (rows.length === 0) return [];
  const { rows: docs } = await db.query<{ id: string }>('select id from documents where initiative_id = $1', [initiativeId]);
  const live = new Set(docs.map((d) => d.id));
  const out: PlainAnnouncementForHistory[] = [];
  for (const r of rows) {
    const read = await Promise.all([
      km.unwrapDek(r.content_dek_ref, r.meta_enc).then((raw) => JSON.parse(raw) as { documentRef?: { id: string; title: string; titleSealed?: true } | null }),
      r.content_enc ? km.unwrapDek(r.content_dek_ref, r.content_enc) : Promise.resolve(null),
    ]).catch(() => null);
    if (!read) continue;
    const [meta, content] = read;
    const ref = meta.documentRef;
    if (!ref || ref.titleSealed || live.has(ref.id)) continue;
    const title = content !== null && content.startsWith(DOCUMENT_SHARED_PREFIX) ? content.slice(DOCUMENT_SHARED_PREFIX.length) : ref.title;
    out.push({
      id: r.id, channel: r.audience === 'verified' ? 'verified' : 'all', title, createdAt: r.created_at.toISOString(),
      digest: createHash('sha256').update(JSON.stringify([r.id, ref.id, ref.title, content]), 'utf8').digest('base64url'),
    });
  }
  return out;
}

const beforeSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: { before: { type: 'string', format: 'date-time', maxLength: 40 } },
  },
} as const;

export async function registerHistoryDocumentRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-documents-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-documents-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const gate = async (auth: Parameters<typeof isLead>[1], initiativeId: string): Promise<{ status: number; error: string } | null> => {
    if (!auth || auth.initiativeId !== initiativeId || !(await isLead(app.db, auth, initiativeId))) return { status: 404, error: 'not_found' };
    return null;
  };

  // Lists them to the organizing team only.
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
    '/initiatives/:id/history/documents',
    { schema: beforeSchema, preHandler: [requireAuth(config), readRateLimit] },
    async (request, reply) => {
      const refused = await gate(request.auth, request.params.id);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const all = await plainDocumentsForHistory(app.db, request.params.id, km, { before: request.query.before ?? null });
      return {
        items: all.filter((d) => !d.held).map(({ held: _held, ...d }) => d),
        waiting: all.filter((d) => d.held).length,
        announcements: await plainAnnouncementsForHistory(app.db, request.params.id, km, { before: request.query.before ?? null }),
      };
    },
  );

  // Takes a document under the group's row lock only while it is still plain, written before the server's
  // moment, with the same digest, no held suggestion, exactly the suggestions the app checked, and the
  // newest channel key.
  app.post<{ Params: { id: string }; Body: { id: string; digest: string; titleSealed: string; bodySealed: string; before: string; suggestions: string[] } }>(
    '/initiatives/:id/history/documents',
    {
      schema: {
        body: {
          type: 'object',
          required: ['id', 'digest', 'titleSealed', 'bodySealed', 'before', 'suggestions'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            titleSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: sealedLengthFor(DOCUMENT_PLAIN.title) },
            bodySealed: { type: 'string', pattern: SEALED_TEXT, maxLength: sealedLengthFor(DOCUMENT_PLAIN.body) },
            before: { type: 'string', format: 'date-time', maxLength: 40 },
            suggestions: { type: 'array', maxItems: 2 * MAX_OPEN_SUGGESTIONS_PER_DOCUMENT, items: { type: 'string', format: 'uuid' } },
          },
        },
      },
      preHandler: [requireAuth(config), sealRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refused = await gate(request.auth, initiativeId);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const writer = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (writer) {
        reply.code(403);
        return { error: writer };
      }
      const sent = request.body;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        const now = (await plainDocumentsForHistory(client, initiativeId, km, { id: sent.id, before: sent.before }))[0];
        if (!now) return { skipped: 'not_plain' } as const;
        if (writtenAfterSealing(config, now.createdAt)) return { skipped: 'after_sealing' } as const;
        if (now.digest !== sent.digest) return { skipped: 'changed' } as const;
        if (now.held) return { skipped: 'suggestions_waiting' } as const;
        const checked = new Set(sent.suggestions);
        if (checked.size !== now.suggestions.length || now.suggestions.some((s) => !checked.has(s.id))) return { skipped: 'changed' } as const;
        if (await sealedUnderOldKey(client, initiativeId, now.channel, [sent.titleSealed, sent.bodySealed])) return { skipped: 'key_not_newest' } as const;
        const { rows } = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId]);
        const dek = rows[0]!.content_dek_ref;
        // Then the title and body are replaced, the version moves on, and the document's announcement
        // quotes the sealed title.
        await client.query(
          'update documents set title_enc = $2, body_enc = $3, text_sealed = true, version = version + 1 where id = $1 and version = $4',
          [sent.id, await km.wrapDek(dek, sent.titleSealed), await km.wrapDek(dek, sent.bodySealed), now.version],
        );
        await quoteDocumentTitleSealed(client, initiativeId, km, dek, now.id, sent.titleSealed);
        return { sealed: sent.id } as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return 'sealed' in outcome ? { sealed: [outcome.sealed], skipped: [] } : { sealed: [], skipped: [{ id: sent.id, reason: outcome.skipped }] };
    },
  );

  // Replaces such an announcement's quoted title with the sealed one, after the same date, digest and
  // newest-key checks.
  app.post<{ Params: { id: string }; Body: { id: string; digest: string; titleSealed: string; before: string } }>(
    '/initiatives/:id/history/document-announcements',
    {
      schema: {
        body: {
          type: 'object',
          required: ['id', 'digest', 'titleSealed', 'before'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            titleSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: sealedLengthFor(DOCUMENT_PLAIN.title) },
            before: { type: 'string', format: 'date-time', maxLength: 40 },
          },
        },
      },
      preHandler: [requireAuth(config), sealRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refused = await gate(request.auth, initiativeId);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const writer = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (writer) {
        reply.code(403);
        return { error: writer };
      }
      const sent = request.body;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        const now = (await plainAnnouncementsForHistory(client, initiativeId, km, { id: sent.id, before: sent.before }))[0];
        if (!now) return { skipped: 'not_plain' } as const;
        if (writtenAfterSealing(config, now.createdAt)) return { skipped: 'after_sealing' } as const;
        if (now.digest !== sent.digest) return { skipped: 'changed' } as const;
        if (await sealedUnderOldKey(client, initiativeId, now.channel, [sent.titleSealed])) return { skipped: 'key_not_newest' } as const;
        const { rows } = await client.query<{ content_dek_ref: string; meta_enc: Buffer }>(
          'select i.content_dek_ref, p.meta_enc from posts p join initiatives i on i.id = p.initiative_id where p.id = $1',
          [sent.id],
        );
        const dek = rows[0]!.content_dek_ref;
        const meta = JSON.parse(await km.unwrapDek(dek, rows[0]!.meta_enc)) as { documentRef: { id: string; title: string; titleSealed?: true } };
        meta.documentRef = { ...meta.documentRef, title: sent.titleSealed, titleSealed: true };
        await client.query('update posts set content_enc = $2, meta_enc = $3 where id = $1', [
          sent.id,
          await km.wrapDek(dek, `${DOCUMENT_SHARED_PREFIX}${sent.titleSealed}`),
          await km.wrapDek(dek, JSON.stringify(meta)),
        ]);
        return { sealed: sent.id } as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return 'sealed' in outcome ? { sealed: [outcome.sealed], skipped: [] } : { sealed: [], skipped: [{ id: sent.id, reason: outcome.skipped }] };
    },
  );
}
