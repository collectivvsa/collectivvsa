// Documents the organizing team shares with the group, and the edits members suggest. Each document is
// plain or sealed in the browser, and a plain one can move only to sealed.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, isMainOrganizer, leadWriteRefusal, memberWriteRefusal } from '../auth/lead.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { ORGANIZER_BROADCAST_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { isInitiativeFrozen, mutateUnlessInitiativeFrozen, touchOrganizerActivity } from '../initiatives/repository.js';
import { audienceForPost, publishCommitted, publishRealtimeEvent } from '../realtime/publish.js';
import { canReadVerified } from '../auth/verified.js';
import type { Document } from './repository.js';
import { enqueueNotificationDigest } from '../notifications/queue.js';
import { insertPost } from '../posts/repository.js';
import {
  AUTHOR_KEY,
  KEY_NOT_NEWEST,
  SEALED_DOCUMENT_BODY_MAX,
  SEALED_DOCUMENT_TITLE_MAX,
  SEALED_SUGGESTION_MAX,
  SEALED_TEXT,
  SUGGESTION_BODY_LIMIT,
  sealedUnderOldKey,
} from '../posts/sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import { authorKeyRefusal } from '../posts/authorKey.js';
import { TEAM_SEALED_TEXT, teamSealedEpoch } from '../teamKeys/sealed.js';
import { newestTeamEpoch } from '../teamKeys/repository.js';
import {
  countDocuments,
  countOpenSuggestions,
  createDocument,
  createSuggestion,
  deleteDocument,
  getDocument,
  getSuggestion,
  listDocuments,
  listSuggestionsForDocument,
  resolveSuggestion,
  updateDocument,
  MAX_DOCUMENTS_PER_INITIATIVE,
  MAX_OPEN_SUGGESTIONS_PER_DOCUMENT,
  MAX_OPEN_SUGGESTIONS_PER_MEMBER_PER_DOCUMENT,
} from './repository.js';

export const TITLE_MAX = 200;
export const BODY_MAX = 100_000;
export const NOTE_MAX = 2000;

const CONFLICT_MARKER_RE = /^(<{7}|={7}|>{7})/m;
function hasConflictMarkers(s: string): boolean {
  return CONFLICT_MARKER_RE.test(s);
}

// Sealed texts are checked only for their form, their size and the newest key of the document's channel.
const sealedField = (maxLength: number) => ({ type: 'string', pattern: SEALED_TEXT, maxLength }) as const;
const SEALED_TITLE = sealedField(SEALED_DOCUMENT_TITLE_MAX);
const SEALED_BODY = sealedField(SEALED_DOCUMENT_BODY_MAX);

const channelOf = (doc: { verifiedOnly: boolean }): 'verified' | 'all' => (doc.verifiedOnly ? 'verified' : 'all');

function kindOf(body: object, plainKeys: readonly string[], sealedKeys: readonly string[]): 'sealed' | 'plain' | 'mixed' | 'none' {
  const has = (keys: readonly string[]) => keys.some((k) => (body as Record<string, unknown>)[k] !== undefined);
  const plain = has(plainKeys);
  const sealed = has(sealedKeys);
  return plain && sealed ? 'mixed' : sealed ? 'sealed' : plain ? 'plain' : 'none';
}

function kindRefusal(
  docSealed: boolean,
  came: ReturnType<typeof kindOf>,
  body: Record<string, unknown>,
  required: { plain: readonly string[]; sealed: readonly string[] },
): string | null {
  if (came === 'mixed') return 'sealed_text_not_allowed';
  if (docSealed) return came === 'sealed' && required.sealed.every((k) => body[k] !== undefined) ? null : 'sealed_text_required';
  if (came === 'sealed') return 'sealed_text_not_allowed';
  return required.plain.every((k) => body[k] !== undefined) ? null : 'invalid_document';
}

function sealingRefusal(body: Record<string, unknown>, required: readonly string[]): string | null {
  return required.every((k) => body[k] !== undefined) ? null : 'sealed_text_required';
}

const createDocumentSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: TITLE_MAX },
      body: { type: 'string', minLength: 0, maxLength: BODY_MAX },
      titleSealed: SEALED_TITLE,
      bodySealed: SEALED_BODY,
      verifiedOnly: { type: 'boolean' },
    },
  },
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
} as const;

const editDocumentSchema = {
  body: {
    type: 'object',
    required: ['expectedVersion'],
    additionalProperties: false,
    properties: {
      body: { type: 'string', minLength: 0, maxLength: BODY_MAX },
      bodySealed: SEALED_BODY,
      titleSealed: SEALED_TITLE,
      expectedVersion: { type: 'integer', minimum: 1 },
      title: { type: 'string', minLength: 1, maxLength: TITLE_MAX },
    },
  },
  params: { type: 'object', required: ['docId'], properties: { docId: { type: 'string' } } },
} as const;

const suggestionSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      proposedBody: { type: 'string', minLength: 1, maxLength: BODY_MAX },
      note: { type: 'string', minLength: 1, maxLength: NOTE_MAX },
      suggestionSealed: { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: SEALED_SUGGESTION_MAX },
      authorKey: { type: 'string', pattern: AUTHOR_KEY },
      baseBody: { type: 'string', minLength: 0, maxLength: BODY_MAX },
      baseVersion: { type: 'integer', minimum: 1 },
    },
  },
  params: { type: 'object', required: ['docId'], properties: { docId: { type: 'string' } } },
} as const;

const resolveSchema = {
  body: {
    type: 'object',
    required: ['status'],
    additionalProperties: false,
    properties: { status: { type: 'string', enum: ['accepted', 'dismissed'] } },
  },
  params: {
    type: 'object',
    required: ['docId', 'sId'],
    properties: { docId: { type: 'string' }, sId: { type: 'string' } },
  },
} as const;

function toWirePost<T extends { authorParticipantId?: string | null }>(post: T): Omit<T, 'authorParticipantId'> {
  const clone: Partial<T> = { ...post };
  delete clone.authorParticipantId;
  return clone as Omit<T, 'authorParticipantId'>;
}

export async function registerDocumentRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'doc-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const createRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'doc-create', limits: ORGANIZER_BROADCAST_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Every route for one document loads it through here: the same group, and for a document shared only
  // with verified members, a reader of the Verified chat. Anyone else gets 404.
  async function visibleDocument(auth: NonNullable<FastifyRequest['auth']>, docId: string): Promise<Document | null> {
    const doc = await getDocument(app.db, docId, app.keyManager);
    if (!doc || doc.initiativeId !== auth.initiativeId) return null;
    if (!doc.verifiedOnly) return doc;
    return (await canReadVerified(app.db, app.keyManager, auth, doc.initiativeId)) ? doc : null;
  }

  // After a document changes, the apps that show it are told: the organizing team for a suggestion or its
  // answer, everyone who can read the document for an edit, a merge or a deletion.
  const tellDocumentChanged = (log: FastifyRequest['log'], doc: Document, who: 'team' | 'readers') =>
    publishCommitted(
      app.redis,
      log,
      doc.initiativeId,
      { type: 'documents_changed', documentId: doc.id },
      who === 'team' ? 'lead' : audienceForPost(channelOf(doc)),
      'a document change',
    );

  // An organizer or co-organizer who may write creates a document under the group's row lock, with a feed
  // announcement quoting its title. One shared only with verified members is announced in the Verified
  // chat and notifies no one.
  app.post<{ Body: { title?: string; body?: string; titleSealed?: string; bodySealed?: string; verifiedOnly?: boolean }; Params: { id: string } }>(
    '/initiatives/:id/documents',
    { schema: createDocumentSchema, preHandler: [requireAuth(config), createRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const auth = request.auth!;
      const refusal = await leadWriteRefusal(app.db, auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ((await countDocuments(app.db, initiativeId)) >= MAX_DOCUMENTS_PER_INITIATIVE) {
        reply.code(429);
        return { error: 'too_many_documents' };
      }

      const verifiedOnly = request.body.verifiedOnly === true;
      const came = kindOf(request.body, ['title', 'body'], ['titleSealed', 'bodySealed']);
      if (came === 'mixed') {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      const sealed = came === 'sealed';
      const title = sealed ? request.body.titleSealed : request.body.title?.trim();
      const body = sealed ? request.body.bodySealed : request.body.body;
      if (!title || body === undefined) {
        reply.code(400);
        return { error: 'invalid_document' };
      }
      if (sealed) {
        if (await sealedUnderOldKey(app.db, initiativeId, verifiedOnly ? 'verified' : 'all', [title, body])) {
          reply.code(409);
          return { error: KEY_NOT_NEWEST };
        }
      } else if (hasConflictMarkers(body)) {
        reply.code(400);
        return { error: 'unresolved_conflict_markers' };
      }
      if (!sealed && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const client = await app.db.connect();
      let doc;
      let announcement;
      try {
        await client.query('begin');
        const guard = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for update',
          [initiativeId],
        );
        const g = guard.rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        if ((await countDocuments(client, initiativeId)) >= MAX_DOCUMENTS_PER_INITIATIVE) {
          await client.query('rollback');
          reply.code(429);
          return { error: 'too_many_documents' };
        }
        const stillAllowed = await leadWriteRefusal(client, auth, initiativeId);
        if (stillAllowed) {
          await client.query('rollback');
          reply.code(403);
          return { error: stillAllowed };
        }
        doc = await createDocument(client, { initiativeId, title, body, audience: verifiedOnly ? 'verified' : 'all', textSealed: sealed }, app.keyManager);
        announcement = await insertPost(
          client,
          {
            initiativeId,
            audience: verifiedOnly ? 'verified' : 'all',
            type: 'update',
            content: `New document shared: ${doc.title}`,
            question: null,
            options: null,
            closesAt: null,
            authorType: 'organizer',
            authorParticipantId: null,
            actorParticipantId: isMainOrganizer(auth, initiativeId) ? null : await memberParticipantId(client, auth, initiativeId),
            notify: !verifiedOnly,
            automated: true,
            documentRef: { id: doc.id, title: doc.title, ...(sealed ? { titleSealed: true as const } : {}) },
          },
          app.keyManager,
        );
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      const wirePost = { ...toWirePost(announcement), agreeCount: 0, iAgreed: false, hasImage: false };
      const bestEffort = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
        try {
          await fn();
        } catch (err) {
          app.log.warn({ err }, `document created but a post-commit side effect failed: ${label}`);
        }
      };
      await bestEffort('realtime publish', () =>
        publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, audienceForPost(verifiedOnly ? 'verified' : 'all')));
      await bestEffort('activity touch', () => touchOrganizerActivity(app.db, initiativeId));
      if (!verifiedOnly) {
        await bestEffort('notification enqueue', () =>
          enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: 'document_created' }));
      }

      reply.code(201);
      return doc;
    },
  );

  // Any member lists the documents, titles only. Open suggestion counts go only to organizer sessions.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/documents',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (request.auth!.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'wrong_initiative' };
      }
      const includeVerified = await canReadVerified(app.db, app.keyManager, request.auth, initiativeId);
      return listDocuments(app.db, initiativeId, app.keyManager, request.auth!.role === 'organizer', includeVerified);
    },
  );

  // One document with its body, to any member who may read it.
  app.get<{ Params: { docId: string } }>(
    '/documents/:docId',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      return doc;
    },
  );

  // An organizer or co-organizer who may write edits a document, at the version they loaded and in the
  // document's kind, checked again under the group's row lock.
  app.post<{ Body: { body?: string; bodySealed?: string; expectedVersion: number; title?: string; titleSealed?: string }; Params: { docId: string } }>(
    '/documents/:docId/edit',
    { schema: editDocumentSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      const refusal = await leadWriteRefusal(app.db, auth, auth.initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (await isInitiativeFrozen(app.db, doc.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const came = kindOf(request.body, ['body', 'title'], ['bodySealed', 'titleSealed']);
      if (came === 'plain' && (await plainFormRefused(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (request.body.expectedVersion !== doc.version) {
        reply.code(409);
        return { error: 'version_mismatch', document: doc };
      }
      const sealing = doc.textSealed !== true && came === 'sealed';
      const wrongKind = sealing
        ? sealingRefusal(request.body, ['bodySealed', 'titleSealed'])
        : kindRefusal(doc.textSealed === true, came, request.body, { plain: ['body'], sealed: ['bodySealed'] });
      if (wrongKind) {
        reply.code(400);
        return { error: wrongKind };
      }
      const sealed = came === 'sealed';
      if (sealed && (await sealedUnderOldKey(app.db, doc.initiativeId, channelOf(doc), [request.body.bodySealed, request.body.titleSealed]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!sealed && (await plainFormRefused(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }

      const newBody = (sealed ? request.body.bodySealed : request.body.body)!;
      const newTitle = sealed ? request.body.titleSealed : request.body.title;
      if (!sealed && hasConflictMarkers(newBody)) {
        reply.code(400);
        return { error: 'unresolved_conflict_markers' };
      }
      const updated = await mutateUnlessInitiativeFrozen(app.db, doc.initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, auth, doc.initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        return updateDocument(client, doc.id, newBody, app.keyManager, request.body.expectedVersion, newTitle, sealing, sealed);
      }, { plain: !sealed });
      if (updated === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (updated === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (updated && 'refused' in updated) {
        reply.code(403);
        return { error: updated.refused };
      }
      if (!updated) {
        const current = await getDocument(app.db, doc.id, app.keyManager);
        if (current) {
          reply.code(409);
          return { error: 'version_mismatch', document: current };
        }
        reply.code(404);
        return { error: 'document_not_found' };
      }
      await tellDocumentChanged(request.log, doc, 'readers');
      return updated;
    },
  );

  // An organizer or co-organizer deletes a document and its suggestions, even while muted, but not while
  // the group is frozen, held or closing. Its announcement stays in the feed.
  app.delete<{ Params: { docId: string } }>(
    '/documents/:docId',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      if (!(await isLead(app.db, auth, auth.initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (await isInitiativeFrozen(app.db, doc.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, doc.initiativeId, async (client) => {
        if (!(await isLead(client, auth, doc.initiativeId))) return 'revoked' as const;
        return deleteDocument(client, doc.id);
      });
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      await tellDocumentChanged(request.log, doc, 'readers');
      reply.code(204);
    },
  );

  // Any member who is not muted suggests an edit, in the document's kind. A sealed suggestion is one
  // envelope for the team and its writer, under the newest team key, naming the writer's own key.
  app.post<{
    Body: {
      proposedBody?: string;
      note?: string;
      baseBody?: string;
      baseVersion?: number;
      suggestionSealed?: string;
      authorKey?: string;
    };
    Params: { docId: string };
  }>(
    '/documents/:docId/suggestions',
    { schema: suggestionSchema, preHandler: [requireAuth(config), writeRateLimit], bodyLimit: SUGGESTION_BODY_LIMIT },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      if (await isInitiativeFrozen(app.db, doc.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const came = kindOf(request.body, ['proposedBody', 'note', 'baseBody'], ['suggestionSealed']);
      const wrongKind = kindRefusal(doc.textSealed === true, came, request.body, {
        plain: ['proposedBody'],
        sealed: ['suggestionSealed'],
      });
      if (wrongKind) {
        reply.code(400);
        return { error: wrongKind };
      }
      const sealed = came === 'sealed';
      if (!sealed && request.body.authorKey !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (sealed && teamSealedEpoch(request.body.suggestionSealed!) !== (await newestTeamEpoch(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: 'team_key_not_newest' };
      }
      if (!sealed && (await plainFormRefused(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }

      if (!sealed && hasConflictMarkers(request.body.proposedBody!)) {
        reply.code(400);
        return { error: 'unresolved_conflict_markers' };
      }
      const blocked = await memberWriteRefusal(app.db, auth, doc.initiativeId);
      if (blocked) {
        reply.code(403);
        return { error: blocked };
      }
      const suggesterParticipantId = auth.role === 'participant' ? auth.subjectId : null;
      if (sealed) {
        const keyRefusal = await authorKeyRefusal(app.db, suggesterParticipantId, request.body.authorKey);
        if (keyRefusal) {
          reply.code(keyRefusal === 'author_key_not_allowed' ? 400 : 409);
          return { error: keyRefusal };
        }
      }
      const client = await app.db.connect();
      let suggestion;
      try {
        await client.query('begin');
        const held = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for update',
          [doc.initiativeId],
        );
        const g = held.rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        const stillAllowed = await memberWriteRefusal(client, auth, doc.initiativeId);
        if (stillAllowed) {
          await client.query('rollback');
          reply.code(403);
          return { error: stillAllowed };
        }
        const { rows: kindNow } = await client.query<{ text_sealed: boolean }>('select text_sealed from documents where id = $1 for update', [doc.id]);
        if (kindNow[0] && kindNow[0].text_sealed !== (doc.textSealed === true)) {
          await client.query('rollback');
          reply.code(409);
          return { error: 'update_required' };
        }
        const openCounts = await countOpenSuggestions(client, doc.id, suggesterParticipantId);
        if (
          openCounts.total >= MAX_OPEN_SUGGESTIONS_PER_DOCUMENT ||
          (suggesterParticipantId !== null && openCounts.own >= MAX_OPEN_SUGGESTIONS_PER_MEMBER_PER_DOCUMENT)
        ) {
          await client.query('rollback');
          reply.code(429);
          return { error: 'too_many_suggestions' };
        }
        suggestion = await createSuggestion(
          client,
          {
            documentId: doc.id,
            initiativeId: doc.initiativeId,
            suggesterParticipantId,
            proposedBody: (sealed ? request.body.suggestionSealed : request.body.proposedBody)!,
            baseBody: sealed ? null : (request.body.baseBody ?? doc.body),
            note: sealed ? null : (request.body.note ?? null),
            baseVersion: request.body.baseVersion ?? doc.version,
            textSealed: sealed,
            ...(sealed ? { authorKey: request.body.authorKey! } : {}),
          },
          app.keyManager,
        );
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      await tellDocumentChanged(request.log, doc, 'team');
      reply.code(201);
      return suggestion;
    },
  );

  // The organizing team sees every suggestion on a document. Any other member sees only their own.
  app.get<{ Params: { docId: string }; Querystring: { limit?: number; after?: string } }>(
    '/documents/:docId/suggestions',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 100 },
            after: { type: 'string', maxLength: 128 },
          },
        },
      },
      preHandler: requireAuth(config),
    },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      const onlyOwn = (await isLead(app.db, auth, doc.initiativeId)) ? null : auth.subjectId ?? null;
      const raw = request.query.after;
      const split = raw ? raw.split('|') : [];
      const after = split.length === 2 && split[0] && split[1] ? { createdAt: split[0], id: split[1] } : undefined;
      return listSuggestionsForDocument(app.db, doc.id, app.keyManager, onlyOwn, { limit: request.query.limit, after });
    },
  );

  // An organizer or co-organizer resolves a suggestion, which deletes it. Refused while the group is
  // frozen, held or closing.
  app.post<{ Body: { status: 'accepted' | 'dismissed' }; Params: { docId: string; sId: string } }>(
    '/documents/:docId/suggestions/:sId/resolve',
    { schema: resolveSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      if (!(await isLead(app.db, auth, auth.initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (await isInitiativeFrozen(app.db, doc.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const suggestion = await getSuggestion(app.db, request.params.sId, app.keyManager);
      if (!suggestion || suggestion.documentId !== doc.id) {
        reply.code(404);
        return { error: 'suggestion_not_found' };
      }
      const ok = await mutateUnlessInitiativeFrozen(app.db, doc.initiativeId, async (client) => {
        if (!(await isLead(client, auth, doc.initiativeId))) return 'revoked' as const;
        return resolveSuggestion(client, suggestion.id);
      });
      if (ok === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (ok === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (!ok) {
        reply.code(404);
        return { error: 'suggestion_not_found' };
      }
      await tellDocumentChanged(request.log, doc, 'team');
      return { id: suggestion.id, status: request.body.status };
    },
  );

  // Accepting applies the merged text and deletes the suggestion in one transaction. Refused to a muted
  // organizer or co-organizer, while the group is frozen, held or closing, and, for a plain merge, once
  // the group's history is marked sealed, read under the group's lock.
  const acceptSchema = {
    body: {
      type: 'object',
      required: ['expectedVersion'],
      additionalProperties: false,
      properties: {
        mergedBody: { type: 'string', minLength: 0, maxLength: BODY_MAX },
        mergedBodySealed: SEALED_BODY,
        titleSealed: SEALED_TITLE,
        expectedVersion: { type: 'integer', minimum: 1 },
      },
    },
    params: { type: 'object', required: ['docId', 'sId'], properties: { docId: { type: 'string' }, sId: { type: 'string' } } },
  } as const;

  app.post<{ Body: { mergedBody?: string; mergedBodySealed?: string; titleSealed?: string; expectedVersion: number }; Params: { docId: string; sId: string } }>(
    '/documents/:docId/suggestions/:sId/accept',
    { schema: acceptSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const doc = await visibleDocument(auth, request.params.docId);
      if (!doc) {
        reply.code(404);
        return { error: 'document_not_found' };
      }
      const refusal = await leadWriteRefusal(app.db, auth, auth.initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (await isInitiativeFrozen(app.db, doc.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const came = kindOf(request.body, ['mergedBody'], ['mergedBodySealed', 'titleSealed']);
      if (came === 'plain' && (await plainFormRefused(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (request.body.expectedVersion !== doc.version) {
        reply.code(409);
        return { error: 'version_mismatch', document: doc };
      }
      const sealing = doc.textSealed !== true && came === 'sealed';
      const wrongKind = sealing
        ? sealingRefusal(request.body, ['mergedBodySealed', 'titleSealed'])
        : request.body.titleSealed !== undefined
          ? 'sealed_text_not_allowed'
          : kindRefusal(doc.textSealed === true, came, request.body, { plain: ['mergedBody'], sealed: ['mergedBodySealed'] });
      if (wrongKind) {
        reply.code(400);
        return { error: wrongKind };
      }
      const sealed = came === 'sealed';
      if (sealed && (await sealedUnderOldKey(app.db, doc.initiativeId, channelOf(doc), [request.body.mergedBodySealed, request.body.titleSealed]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!sealed && (await plainFormRefused(app.db, doc.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }

      const mergedBody = (sealed ? request.body.mergedBodySealed : request.body.mergedBody)!;
      if (!sealed && hasConflictMarkers(mergedBody)) {
        reply.code(400);
        return { error: 'unresolved_conflict_markers' };
      }
      const suggestion = await getSuggestion(app.db, request.params.sId, app.keyManager);
      if (!suggestion || suggestion.documentId !== doc.id) {
        reply.code(404);
        return { error: 'suggestion_not_found' };
      }

      const client = await app.db.connect();
      try {
        await client.query('begin');
        const held = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string; history_sealed_at: Date | null }>(
          'select frozen, legal_hold, close_requested_at, status, history_sealed_at from initiatives where id = $1 for update',
          [doc.initiativeId],
        );
        const g = held.rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        if (!sealed && g.history_sealed_at !== null) {
          await client.query('rollback');
          reply.code(409);
          return { error: PLAIN_FORM_REFUSED };
        }
        const stillAllowed = await leadWriteRefusal(client, auth, doc.initiativeId);
        if (stillAllowed) {
          await client.query('rollback');
          reply.code(403);
          return { error: stillAllowed };
        }
        const resolved = await resolveSuggestion(client, suggestion.id);
        if (!resolved) {
          await client.query('rollback');
          reply.code(404);
          return { error: 'suggestion_not_found' };
        }
        const updated = await updateDocument(client, doc.id, mergedBody, app.keyManager, request.body.expectedVersion, sealing ? request.body.titleSealed : undefined, sealing, sealed);
        if (!updated) {
          await client.query('rollback');
          const current = await getDocument(app.db, doc.id, app.keyManager);
          if (current) {
            reply.code(409);
            return { error: 'version_mismatch', document: current };
          }
          reply.code(404);
          return { error: 'document_not_found' };
        }
        await client.query('commit');
        await tellDocumentChanged(request.log, doc, 'readers');
        return updated;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
  );
}
