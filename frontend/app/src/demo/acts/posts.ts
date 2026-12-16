// In the demo: editing a message, the organizers' endorsement, reporting a message, muting a member and
// bookmarks, each shown until a reload and sent nowhere.
import type { DemoAction, DemoOverlay } from '../server';
import type { DemoSession } from '../recording';
import { bare, eachObject, isObject, ok, parseBody, text, type DemoContext, type DemoModule, type Json } from './kit';

const EDIT = /^\/posts\/([^/]+)\/edit$/;
const ENDORSE = /^\/posts\/([^/]+)\/(endorse|unendorse)$/;
const REPORT = /^\/posts\/([^/]+)\/report$/;
const MUTE = /^\/initiatives\/[^/]+\/chat\/(mute|unmute)$/;
const PARTICIPANTS = /^\/initiatives\/[^/]+\/participants$/;
const BOOKMARK = /^\/posts\/([^/]+)\/bookmark$/;
const BOOKMARK_DELETE = /^\/posts\/([^/]+)\/bookmark\/delete$/;
const BOOKMARKS = /^\/initiatives\/[^/]+\/(?:(room|verified)\/)?bookmarks$/;
const BAR_AUDIENCE: Record<string, string> = { '': 'all', room: 'leads', verified: 'verified' };
const IDENTITY_DISMISS = /^\/initiatives\/[^/]+\/identity-notice\/dismiss$/;
const DELETION_DISMISS = /^\/initiatives\/[^/]+\/post-deletions\/(?:[^/]+\/dismiss|dismiss-all)$/;
const SELF = /^\/participants\/me$/;

interface MarkChange {
  session: DemoSession;
  postId: string;
  scope: 'private' | 'global';
  audience: string;
  mark: Json | null;
}

export function postsModule(ctx: DemoContext): DemoModule {
  const edits = new Map<string, Json>();
  const endorsed = new Map<string, boolean>();
  const reported = new Set<string>();

  const edit: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? EDIT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const before = ctx.postNow(session, id);
    if (!before) return null;
    const body = parseBody(request);
    const sealed = text(body, 'contentSealed');
    const change: Json = {
      content: sealed ?? text(body, 'content') ?? before.content,
      editedAt: ctx.now(),
      ...(sealed ? { textSealed: true, frankingTag: body.frankingTag ?? null } : {}),
      ...(typeof body.authorKey === 'string' ? { authorKey: body.authorKey } : {}),
    };
    edits.set(id, { ...(edits.get(id) ?? {}), ...change });
    return ok({ ...before, ...change });
  };

  const endorse: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? ENDORSE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const before = ctx.postNow(session, id);
    if (!before) return null;
    const value = m[2] === 'endorse';
    endorsed.set(id, value);
    return ok({ count: typeof before.agreeCount === 'number' ? before.agreeCount : 0, iAgreed: before.iAgreed === true, organizerAgreed: value });
  };

  const report: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? REPORT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous' || !ctx.postNow(session, m[1]!)) return null;
    reported.add(`${session} ${m[1]}`);
    return ok({ ok: true });
  };

  const postOverlay: DemoOverlay = (_request, session, response) => {
    if (edits.size === 0 && endorsed.size === 0 && reported.size === 0) return response;
    eachObject(response, (o) => {
      if (typeof o.id !== 'string' || !('agreeCount' in o)) return;
      const change = edits.get(o.id);
      if (change) Object.assign(o, change);
      const stamp = endorsed.get(o.id);
      if (stamp !== undefined) o.organizerAgreed = stamp;
      if (reported.has(`${session} ${o.id}`)) o.iReported = true;
    });
    return response;
  };

  const muted = new Map<string, boolean>();
  const mute: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? MUTE.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const handle = text(parseBody(request), 'handle');
    if (!handle) return null;
    const canPost = m[1] === 'unmute';
    muted.set(handle, canPost);
    return ok({ handle, canPost });
  };
  const rosterOverlay: DemoOverlay = (request, _session, response) => {
    if (muted.size === 0 || !PARTICIPANTS.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.participants)) return response;
    for (const p of response.participants) {
      if (isObject(p) && typeof p.handle === 'string' && muted.has(p.handle)) p.canPost = muted.get(p.handle);
    }
    return response;
  };

  const changes: MarkChange[] = [];
  const setMark: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? BOOKMARK.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const postId = m[1]!;
    const post = ctx.postNow(session, postId);
    if (!post) return null;
    const body = parseBody(request);
    const scope = body.scope === 'global' && session === 'organizer' ? 'global' : 'private';
    const sealed = text(body, 'nameSealed');
    const mark: Json = {
      postId,
      name: sealed ?? text(body, 'name') ?? '',
      scope,
      mine: true,
      highPriority: scope === 'global' && body.highPriority === true,
      createdAt: ctx.now(),
      postCreatedAt: post.createdAt,
      ...(sealed ? { nameSealed: true } : {}),
      audience: post.audience ?? 'all',
    };
    changes.push({ session, postId, scope, audience: String(mark.audience), mark });
    return ok({ bookmark: mark });
  };
  const removeMark: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? BOOKMARK_DELETE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const post = ctx.postNow(session, m[1]!);
    const scope = parseBody(request).scope === 'global' && session === 'organizer' ? 'global' : 'private';
    changes.push({ session, postId: m[1]!, scope, audience: String(post?.audience ?? 'all'), mark: null });
    return ok({ removed: true });
  };
  const barOverlay: DemoOverlay = (request, session, response) => {
    const m = BOOKMARKS.exec(bare(request.path));
    if (!m || changes.length === 0 || !isObject(response) || !Array.isArray(response.bookmarks)) return response;
    const audience = BAR_AUDIENCE[m[1] ?? '']!;
    const list = response.bookmarks.filter(isObject);
    for (const c of changes) {
      if (c.audience !== audience || (c.scope === 'private' && c.session !== session)) continue;
      const at = list.findIndex((b) => b.postId === c.postId && b.scope === c.scope && (c.scope === 'global' || b.mine === true));
      const mark: Json | null = c.mark ? { ...c.mark, mine: c.scope === 'private' || session === 'organizer' } : null;
      if (mark?.highPriority) for (const b of list) if (b.scope === 'global') b.highPriority = false;
      if (at !== -1) {
        if (mark) list[at] = { ...mark, createdAt: list[at]!.createdAt ?? mark.createdAt };
        else list.splice(at, 1);
      } else if (mark) {
        list.push(mark);
      }
    }
    return { ...response, bookmarks: list };
  };

  // Closing the note that anyone can choose any username, or a note that a message was removed, keeps it
  // closed until a reload.
  const identityDismissed = new Map<DemoSession, string>();
  const dismissIdentity: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !IDENTITY_DISMISS.test(bare(request.path)) || session === 'anonymous') return null;
    const at = ctx.now();
    identityDismissed.set(session, at);
    return ok({ dismissedAt: at });
  };
  const dismissDeletion: DemoAction = (request, session) => {
    if (request.method !== 'POST' || session === 'anonymous') return null;
    const p = bare(request.path);
    if (!DELETION_DISMISS.test(p)) return null;
    return p.endsWith('/dismiss-all') ? ok({ cleared: 0 }) : ok(null, 204);
  };
  const selfOverlay: DemoOverlay = (request, session, response) => {
    const at = identityDismissed.get(session);
    if (!at || !SELF.test(bare(request.path)) || !isObject(response)) return response;
    return { ...response, identityNoticeDismissedAt: at };
  };

  return {
    actions: [edit, endorse, report, mute, setMark, removeMark, dismissIdentity, dismissDeletion],
    overlays: [postOverlay, rosterOverlay, barOverlay, selfOverlay],
  };
}
