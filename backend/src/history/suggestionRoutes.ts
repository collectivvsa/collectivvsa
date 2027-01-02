// Re-sealing plain suggested edits on sealed documents by an organizing-team app. A suggestion whose
// writer has left or has no key pair stays plain.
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
import { FRANKING_VALUE, SEALED_TEXT, frankingMatches, keyFingerprint, sealedUnderOldKey } from '../posts/sealedText.js';
import { TEAM_SEALED_TEXT, teamSealedEpoch } from '../teamKeys/sealed.js';
import { newestTeamEpoch } from '../teamKeys/repository.js';
import { BODY_MAX, NOTE_MAX } from '../documents/routes.js';
import { sealedLengthFor } from './routes.js';
import { nameSecondHalves } from '../secondKeys/repository.js';

type Queryable = Pool | PoolClient;
interface Keys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}

const PROPOSAL_MAX = sealedLengthFor(BODY_MAX);
const NOTE_SEALED_MAX = sealedLengthFor(NOTE_MAX);
const ENVELOPE_MAX = Math.ceil(((2 * PROPOSAL_MAX + NOTE_SEALED_MAX + 64) * 4) / 3) + 5120;

export interface PlainSuggestionForHistory {
  id: string;
  documentId: string;
  channel: 'all' | 'verified';
  documentTitleSealed: string;
  writerHandle: string;
  writerPublicKey: string;
  proposed: string;
  base: string | null;
  note: string | null;
  createdAt: string;
  digest: string;
}

const suggestionDigest = (id: string, proposed: string, base: string | null, note: string | null) =>
  createHash('sha256').update(JSON.stringify([id, proposed, base, note]), 'utf8').digest('base64url');

// Lists plain suggestions with a digest of the proposal, the text it was drafted against and the note. One
// with no recorded base text, or whose texts will not open, is left out.
export async function plainSuggestionsForHistory(
  db: Queryable,
  initiativeId: string,
  km: Keys,
  opts: { id?: string; before?: string | null; documentId?: string; onPlainDocuments?: boolean } = {},
): Promise<PlainSuggestionForHistory[]> {
  const { rows } = await db.query<{
    id: string; document_id: string; audience: string; title_enc: Buffer; proposed_body_enc: Buffer; base_body_enc: Buffer | null; note_enc: Buffer | null;
    created_at: Date; handle: string | null; public_key: string | null; content_dek_ref: string;
  }>(
    `select s.id, s.document_id, d.audience, d.title_enc, s.proposed_body_enc, s.base_body_enc, s.note_enc, s.created_at, p.handle, p.public_key,
            i.content_dek_ref
       from document_suggestions s join documents d on d.id = s.document_id join initiatives i on i.id = s.initiative_id
       left join participants p on p.id = s.suggester_participant_id
      where s.initiative_id = $1 and not s.text_sealed and d.text_sealed = $5 and s.base_body_enc is not null
        and ($2::uuid is null or s.id = $2::uuid) and ($3::timestamptz is null or s.created_at < $3::timestamptz)
        and ($4::uuid is null or s.document_id = $4::uuid)
      order by s.created_at, s.id`,
    [initiativeId, opts.id ?? null, opts.before ?? null, opts.documentId ?? null, opts.onPlainDocuments !== true],
  );
  const out: PlainSuggestionForHistory[] = [];
  for (const r of rows) {
    if (!r.handle || !r.public_key) continue;
    const open = (enc: Buffer | null) => (enc ? km.unwrapDek(r.content_dek_ref, enc) : Promise.resolve(null));
    const texts = await Promise.all([open(r.title_enc), open(r.proposed_body_enc), open(r.base_body_enc), open(r.note_enc)]).catch(() => null);
    if (!texts || texts[0] === null || texts[1] === null) continue;
    const [title, proposed, base, note] = texts as [string, string, string | null, string | null];
    out.push({
      id: r.id, documentId: r.document_id, channel: r.audience === 'verified' ? 'verified' : 'all', documentTitleSealed: title,
      writerHandle: r.handle, writerPublicKey: r.public_key, proposed, base, note,
      createdAt: r.created_at.toISOString(), digest: suggestionDigest(r.id, proposed, base, note),
    });
  }
  return out;
}

interface Franked { inner: string; frankingTag: string; frankingKey: string }
interface SealedSuggestionItem { id: string; digest: string; suggestionSealed: string; proposal: Franked; base: Franked; note?: Franked }
type Skip = 'not_plain' | 'changed' | 'malformed' | 'key_not_newest' | 'tag_mismatch' | 'after_sealing';

const beforeSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: { before: { type: 'string', format: 'date-time', maxLength: 40 } },
  },
} as const;

export async function registerHistorySuggestionRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-suggestions-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-suggestions-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const gate = async (auth: Parameters<typeof isLead>[1], initiativeId: string): Promise<{ status: number; error: string } | null> => {
    if (!auth || auth.initiativeId !== initiativeId || !(await isLead(app.db, auth, initiativeId))) return { status: 404, error: 'not_found' };
    return null;
  };

  app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
    '/initiatives/:id/history/suggestions',
    { schema: beforeSchema, preHandler: [requireAuth(config), readRateLimit] },
    async (request, reply) => {
      const refused = await gate(request.auth, request.params.id);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const items = await plainSuggestionsForHistory(app.db, request.params.id, km, { before: request.query.before ?? null });
      return { items: await nameSecondHalves(app.db, request.params.id, items, (r) => r.writerPublicKey) };
    },
  );

  const franked = (max: number) => ({
    type: 'object',
    required: ['inner', 'frankingTag', 'frankingKey'],
    additionalProperties: false,
    properties: {
      inner: { type: 'string', pattern: SEALED_TEXT, maxLength: max },
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
      frankingKey: { type: 'string', pattern: FRANKING_VALUE },
    },
  }) as const;
  // Checks under the group's row lock: still plain, written before the server's moment, the same digest,
  // the envelope under the newest team key and its three texts under the newest key of the document's
  // channel.
  app.post<{ Params: { id: string }; Body: SealedSuggestionItem }>(
    '/initiatives/:id/history/suggestions',
    {
      bodyLimit: 8 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['id', 'digest', 'suggestionSealed', 'proposal', 'base'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            suggestionSealed: { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: ENVELOPE_MAX },
            proposal: franked(PROPOSAL_MAX),
            base: franked(PROPOSAL_MAX),
            note: franked(NOTE_SEALED_MAX),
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
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client): Promise<{ refused: string } | { sealed: string } | { skipped: Skip }> => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' };
        const now = (await plainSuggestionsForHistory(client, initiativeId, km, { id: sent.id }))[0];
        if (!now) return { skipped: 'not_plain' };
        if (writtenAfterSealing(config, now.createdAt)) return { skipped: 'after_sealing' };
        if (now.digest !== sent.digest) return { skipped: 'changed' };
        if ((now.note !== null) !== (sent.note !== undefined)) return { skipped: 'malformed' };
        const newestTeam = await newestTeamEpoch(client, initiativeId);
        const inners = [sent.proposal.inner, sent.base.inner, ...(sent.note ? [sent.note.inner] : [])];
        if (newestTeam === null || teamSealedEpoch(sent.suggestionSealed) !== newestTeam || (await sealedUnderOldKey(client, initiativeId, now.channel, inners))) {
          return { skipped: 'key_not_newest' };
        }
        // The franking tags over the proposal, the base text and the note must match the plain words held,
        // bound to the writer's handle and key and to the suggestion's date as history.
        const author = `@${now.writerHandle}~${keyFingerprint(now.writerPublicKey)}`;
        const checks: Array<[Franked, 'document-suggestion' | 'document-base' | 'document-note', string]> = [
          [sent.proposal, 'document-suggestion', now.proposed],
          [sent.base, 'document-base', now.base ?? ''],
          ...(sent.note && now.note !== null ? [[sent.note, 'document-note', now.note] as [Franked, 'document-note', string]] : []),
        ];
        for (const [part, purpose, text] of checks) {
          const tagged = frankingMatches({
            context: { initiativeId, purpose, channel: now.channel, author, history: now.createdAt },
            sealed: part.inner,
            tag: part.frankingTag,
            text,
            frankingKey: part.frankingKey,
          });
          if (!tagged) return { skipped: 'tag_mismatch' };
        }
        // Then the envelope replaces the texts, and the writer's key fingerprint and the tags are kept,
        // encrypted with the group's content key.
        const { rows } = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId]);
        const dek = rows[0]!.content_dek_ref;
        const tags = { proposal: sent.proposal.frankingTag, base: sent.base.frankingTag, ...(sent.note ? { note: sent.note.frankingTag } : {}) };
        await client.query(
          `update document_suggestions set proposed_body_enc = $2, note_enc = null, base_body_enc = null, text_sealed = true, author_key_enc = $3, franking_tags_enc = $4
            where id = $1 and not text_sealed`,
          [sent.id, await km.wrapDek(dek, sent.suggestionSealed), await km.wrapDek(dek, keyFingerprint(now.writerPublicKey)), await km.wrapDek(dek, JSON.stringify(tags))],
        );
        return { sealed: sent.id };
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
