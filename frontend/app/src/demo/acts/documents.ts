// In the demo: writing, editing and deleting documents, suggesting an edit, and accepting or dismissing a
// suggestion, each shown until a reload and sent nowhere. A new document is announced in the feed. A search
// of the documents is matched on the device, as in the app.
import type { DemoAction, DemoOverlay } from '../server';
import { bare, isObject, newId, ok, parseBody, text, type Channel, type DemoContext, type DemoModule, type Json } from './kit';

const CREATE = /^\/initiatives\/[^/]+\/documents$/;
const ONE = /^\/documents\/([^/]+)$/;
const EDIT = /^\/documents\/([^/]+)\/edit$/;
const SUGGESTIONS = /^\/documents\/([^/]+)\/suggestions$/;
const RESOLVE = /^\/documents\/([^/]+)\/suggestions\/([^/]+)\/(accept|resolve)$/;
const LIST = /^\/initiatives\/[^/]+\/documents$/;
const SEARCH = /^\/initiatives\/[^/]+\/search$/;

const DOCUMENT_SHARED_PREFIX = 'New document shared: ';

export function documentsModule(ctx: DemoContext): DemoModule {
  const docs = new Map<string, Json | null>();
  const createdOrder: string[] = [];
  const suggested = new Map<string, Json[]>();
  const resolved = new Map<string, string>();

  const recordedDoc = (id: string): Json | null => {
    for (const session of ['organizer', 'member'] as const) {
      const found = ctx.lastAnswer(session, (p) => p === `/documents/${id}`);
      if (isObject(found)) return found;
    }
    return null;
  };
  const docNow = (id: string): Json | null => (docs.has(id) ? docs.get(id)! : recordedDoc(id));

  const create: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !CREATE.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const title = text(body, 'titleSealed') ?? text(body, 'title');
    const content = text(body, 'bodySealed') ?? text(body, 'body');
    if (title === null || content === null) return null;
    const at = ctx.now();
    const verifiedOnly = body.verifiedOnly === true;
    const doc: Json = {
      id: newId(),
      initiativeId: ctx.recording.initiativeId,
      title,
      body: content,
      version: 1,
      createdAt: at,
      updatedAt: at,
      verifiedOnly,
      ...(typeof body.titleSealed === 'string' ? { textSealed: true } : {}),
    };
    docs.set(doc.id as string, doc);
    createdOrder.unshift(doc.id as string);
    const channel: Channel = verifiedOnly ? 'verified/posts' : 'posts';
    const announcement = ctx.newPost(session, channel, {
      content: `${DOCUMENT_SHARED_PREFIX}${title}`,
      automated: true,
      notify: !verifiedOnly,
      documentRef: { id: doc.id, title, ...(doc.textSealed ? { titleSealed: true } : {}) },
      authorKey: null,
    });
    if (announcement) ctx.addPost(session, channel, announcement);
    return ok(doc, 201);
  };

  const readOne: DemoAction = (request) => {
    if (request.method !== 'GET') return null;
    const m = ONE.exec(bare(request.path));
    if (!m || !docs.has(m[1]!)) return null;
    const doc = docs.get(m[1]!);
    return doc ? ok(structuredClone(doc)) : ok({ error: 'document_not_found' }, 404);
  };

  const remove: DemoAction = (request, session) => {
    const m = request.method === 'DELETE' ? ONE.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer' || !docNow(m[1]!)) return null;
    docs.set(m[1]!, null);
    return ok(null, 204);
  };

  const nextVersion = (id: string, body: string | null, title: string | null): Json | null => {
    const before = docNow(id);
    if (!before) return null;
    const next: Json = {
      ...before,
      ...(body !== null ? { body } : {}),
      ...(title !== null ? { title } : {}),
      version: (typeof before.version === 'number' ? before.version : 1) + 1,
      updatedAt: ctx.now(),
    };
    docs.set(id, next);
    return next;
  };

  const edit: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? EDIT.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const body = parseBody(request);
    const next = nextVersion(m[1]!, text(body, 'bodySealed') ?? text(body, 'body'), text(body, 'titleSealed') ?? text(body, 'title'));
    return next ? ok(structuredClone(next)) : null;
  };

  const suggest: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? SUGGESTIONS.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous' || !docNow(m[1]!)) return null;
    const body = parseBody(request);
    const self = ctx.recordedSelf(session);
    const sealed = text(body, 'suggestionSealed');
    const suggestion: Json = {
      id: newId(),
      documentId: m[1],
      suggesterUsername: null,
      suggesterName: self.name ?? null,
      suggesterHandle: self.handle ?? null,
      proposedBody: sealed ?? text(body, 'proposedBody') ?? '',
      baseBody: sealed ? null : (text(body, 'baseBody') ?? null),
      note: sealed ? null : (text(body, 'note') ?? null),
      baseVersion: typeof body.baseVersion === 'number' ? body.baseVersion : 1,
      status: 'open',
      createdAt: ctx.now(),
      resolvedAt: null,
      ...(sealed ? { textSealed: true } : {}),
      ...(typeof body.authorKey === 'string' ? { authorKey: body.authorKey } : {}),
    };
    suggested.set(m[1]!, [...(suggested.get(m[1]!) ?? []), suggestion]);
    return ok(structuredClone(suggestion), 201);
  };

  const resolve: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? RESOLVE.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const [, documentId, suggestionId, how] = m;
    const body = parseBody(request);
    if (how === 'accept') {
      const next = nextVersion(documentId!, text(body, 'mergedBodySealed') ?? text(body, 'mergedBody'), text(body, 'titleSealed'));
      if (!next) return null;
      resolved.set(suggestionId!, 'accepted');
      return ok(structuredClone(next));
    }
    const status = body.status === 'accepted' ? 'accepted' : 'dismissed';
    resolved.set(suggestionId!, status);
    return ok({ id: suggestionId, status });
  };

  const readSuggestions: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? SUGGESTIONS.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous' || !docs.has(m[1]!) || recordedDoc(m[1]!)) return null;
    const open = (suggested.get(m[1]!) ?? []).filter((s) => !resolved.has(s.id as string));
    return ok({ suggestions: structuredClone(open), hasMore: false, cursor: null, total: open.length });
  };

  const search: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !SEARCH.test(bare(request.path)) || session === 'anonymous' || parseBody(request).scope !== 'documents') return null;
    const listPath = `/initiatives/${ctx.recording.initiativeId}/documents`;
    const recordedList = ctx.lastAnswer(session, (p) => p === listPath);
    if (!Array.isArray(recordedList)) return null;
    const listed = ctx.overlaid({ method: 'GET', path: listPath, token: null, body: null }, session, structuredClone(recordedList));
    const found = (Array.isArray(listed) ? listed : [])
      .map((d) => (isObject(d) && typeof d.id === 'string' ? docNow(d.id) : null))
      .filter((d): d is Json => isObject(d))
      .sort((a, b) => `${String(b.createdAt)} ${String(b.id)}`.localeCompare(`${String(a.createdAt)} ${String(a.id)}`));
    const sealed: Json[] = [];
    const plain: Json[] = [];
    for (const d of found) {
      const title = typeof d.title === 'string' ? d.title : '';
      const content = typeof d.body === 'string' ? d.body : '';
      if (d.textSealed === true) {
        sealed.push({
          id: d.id, createdAt: d.createdAt, contentSealed: content, titleSealed: title, verifiedOnly: d.verifiedOnly === true,
          authorType: 'organizer', authorHandle: null, frankingTag: null, authorKey: null,
        });
        continue;
      }
      if (title) plain.push({ id: d.id, createdAt: d.createdAt, field: 'title', text: title });
      if (content) plain.push({ id: d.id, createdAt: d.createdAt, field: 'body', text: content });
    }
    return ok({ matches: [], scanned: found.length, scannedBackTo: null, cursor: null, ...(sealed.length ? { sealed } : {}), ...(plain.length ? { plain } : {}) });
  };

  const openCount = (id: string, recordedOpen: number): number => {
    const added = suggested.get(id) ?? [];
    const stillOpen = added.filter((s) => !resolved.has(s.id as string)).length;
    let closed = 0;
    for (const sid of resolved.keys()) if (!added.some((s) => s.id === sid) && recordedSuggestionOf(sid) === id) closed += 1;
    return Math.max(0, recordedOpen + stillOpen - closed);
  };
  const recordedSuggestionOf = (suggestionId: string): string | null => {
    for (const x of ctx.recording.exchanges) {
      if (x.method !== 'GET' || !isObject(x.response) || !Array.isArray(x.response.suggestions)) continue;
      for (const s of x.response.suggestions) if (isObject(s) && s.id === suggestionId) return String(s.documentId);
    }
    return null;
  };

  const listOverlay: DemoOverlay = (request, _session, response) => {
    if (!LIST.test(bare(request.path)) || !Array.isArray(response)) return response;
    const summary = (d: Json, recordedOpen: number): Json => ({
      id: d.id,
      title: d.title,
      version: d.version,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      openSuggestionCount: openCount(String(d.id), recordedOpen),
      verifiedOnly: d.verifiedOnly === true,
      ...(d.textSealed ? { textSealed: true } : {}),
    });
    const kept: Json[] = [];
    for (const d of response) {
      if (!isObject(d) || typeof d.id !== 'string') continue;
      if (docs.has(d.id)) {
        const now = docs.get(d.id);
        if (now) kept.push(summary(now, typeof d.openSuggestionCount === 'number' ? d.openSuggestionCount : 0));
      } else if (resolved.size > 0 || suggested.size > 0) {
        kept.push({ ...d, openSuggestionCount: openCount(d.id, typeof d.openSuggestionCount === 'number' ? d.openSuggestionCount : 0) });
      } else {
        kept.push(d);
      }
    }
    const fresh = createdOrder.map((id) => docs.get(id)).filter((d): d is Json => isObject(d)).map((d) => summary(d, 0));
    return [...fresh, ...kept];
  };

  const docOverlay: DemoOverlay = (request, _session, response) => {
    const m = ONE.exec(bare(request.path));
    if (!m || !isObject(response) || !docs.has(m[1]!)) return response;
    const now = docs.get(m[1]!);
    return now ? structuredClone(now) : { error: 'document_not_found' };
  };

  const suggestionsOverlay: DemoOverlay = (request, session, response) => {
    const m = SUGGESTIONS.exec(bare(request.path));
    if (!m || !isObject(response) || !Array.isArray(response.suggestions)) return response;
    const list = [
      ...response.suggestions.filter((s) => isObject(s) && !resolved.has(s.id as string)),
      ...(session === 'anonymous' ? [] : (suggested.get(m[1]!) ?? []).filter((s) => !resolved.has(s.id as string))),
    ];
    return { ...response, suggestions: structuredClone(list), total: list.length };
  };

  return {
    actions: [create, readOne, remove, edit, suggest, resolve, readSuggestions, search],
    overlays: [listOverlay, docOverlay, suggestionsOverlay],
  };
}
