// In the demo: a member's conversation with the organizing team (messages, meeting invitations and their
// answers) and the Contact tab, each shown until a reload and sent nowhere. Nobody answers in the demo. Each can
// be searched, as in the app.
import type { DemoAction, DemoOverlay } from '../server';
import type { DemoSession } from '../recording';
import { QUIET_READ, bare, eachObject, hasCursor, isObject, newId, ok, parseBody, queryOf, text, type DemoContext, type DemoModule, type Json } from './kit';
import { matchesNeedle, snippetAround } from '../../lib/searchMatch';

const MEMBER_THREAD = /^\/initiatives\/[^/]+\/team-thread$/;
const LEAD_THREAD = /^\/initiatives\/[^/]+\/team-threads\/([^/]+)$/;
const LEAD_MEETING = /^\/initiatives\/[^/]+\/team-threads\/([^/]+)\/meetings$/;
const THREADS = /^\/initiatives\/[^/]+\/team-threads$/;
const TEAM_MESSAGE = /^\/team-messages\/([^/]+)$/;
const TEAM_MESSAGE_ACT = /^\/team-messages\/([^/]+)\/(edit|rsvp|held)$/;
const TRUST_SHARE = /^\/initiatives\/[^/]+\/trust\/share$/;
const TRUST = /^\/initiatives\/[^/]+\/trust$/;
const SUPPORT = /^\/support\/messages$/;
const SUPPORT_ACT = /^\/support\/messages\/([^/]+)\/(edit|delete)$/;
const REPORT_THREAD = /^\/support\/report-threads\/([^/]+)$/;
const REPORT_SEND = /^\/support\/report-threads\/([^/]+)\/messages$/;
const PARTICIPATION = /^\/initiatives\/[^/]+\/participation$/;
const SEARCH = /^\/initiatives\/[^/]+\/search$/;
const READ_MARKERS = /^\/initiatives\/[^/]+\/read-markers$/;

interface Added {
  by: DemoSession;
  message: Json;
}

export function conversationsModule(ctx: DemoContext): DemoModule {
  const added = new Map<string, Added[]>();
  const patches = new Map<string, Json>();
  const deleted = new Set<string>();
  let heldDelta = 0;

  const add = (thread: string, by: DemoSession, message: Json) => added.set(thread, [...(added.get(thread) ?? []), { by, message }]);

  const authorOf = (session: DemoSession): Json => {
    const self = ctx.recordedSelf(session);
    const role = self.isOrganizer === true ? 'organizer' : self.coOrganizerState === 'accepted' ? 'coOrganizer' : 'member';
    return {
      authorName: typeof self.username === 'string' ? self.username : self.handle,
      authorSealedName: self.name ?? null,
      authorHandle: self.handle,
      authorAvatar: self.avatar ?? null,
      authorEmblem: self.emblem ?? null,
      authorRole: role,
    };
  };

  const teamMessage = (session: DemoSession, fromMember: boolean, fields: Json): Json => ({
    id: newId(),
    fromMember,
    ...authorOf(session),
    mine: true,
    body: '',
    createdAt: ctx.now(),
    editedAt: null,
    meeting: null,
    trustShare: null,
    ...fields,
  });

  const textOf = (body: Json): Json => {
    const sealed = text(body, 'bodySealed');
    return sealed ? { body: sealed, bodySealed: true } : { body: text(body, 'body') ?? '' };
  };

  const findMessage = (id: string): { message: Json; thread: string | null } | null => {
    for (const [thread, list] of added) {
      const hit = list.find((a) => a.message.id === id);
      if (hit) return { message: hit.message, thread };
    }
    let found: Json | null = null;
    for (const x of ctx.recording.exchanges) {
      if (x.method !== 'GET') continue;
      eachObject(x.response, (o) => {
        if (!found && o.id === id && ('fromMember' in o || 'senderRole' in o)) found = o;
      });
    }
    return found ? { message: found, thread: null } : null;
  };
  const messageNow = (id: string): Json | null => {
    const hit = findMessage(id);
    return hit ? { ...hit.message, ...(patches.get(id) ?? {}) } : null;
  };

  const writeAsMember: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !MEMBER_THREAD.test(bare(request.path)) || session !== 'member') return null;
    const message = teamMessage(session, true, textOf(parseBody(request)));
    add(`team:${ctx.recordedSelf(session).handle}`, session, message);
    return ok(structuredClone(message), 201);
  };
  const replyAsLead: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? LEAD_THREAD.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const message = teamMessage(session, false, textOf(parseBody(request)));
    add(`team:${decodeURIComponent(m[1]!)}`, session, message);
    return ok(structuredClone(message), 201);
  };
  const inviteToMeeting: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? LEAD_MEETING.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const body = parseBody(request);
    const whereSealed = text(body, 'whereSealed');
    const noteSealed = text(body, 'noteSealed');
    const message = teamMessage(session, false, {
      ...(noteSealed ? { body: noteSealed, bodySealed: true } : { body: text(body, 'note') ?? '' }),
      meeting: {
        at: body.at,
        mode: body.mode,
        where: whereSealed ?? text(body, 'where') ?? '',
        ...(whereSealed ? { whereSealed: true } : {}),
        rsvp: null,
        heldAt: null,
      },
    });
    add(`team:${decodeURIComponent(m[1]!)}`, session, message);
    return ok(structuredClone(message), 201);
  };
  const actOnTeamMessage: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? TEAM_MESSAGE_ACT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const [, id, how] = m;
    const before = messageNow(id!);
    if (!before) return null;
    const body = parseBody(request);
    let change: Json;
    if (how === 'edit') change = { ...textOf(body), editedAt: ctx.now() };
    else if (how === 'rsvp') change = { meeting: { ...(isObject(before.meeting) ? before.meeting : {}), rsvp: body.answer === 'yes' ? 'yes' : 'no' } };
    else {
      const wasHeld = isObject(before.meeting) && typeof before.meeting.heldAt === 'string';
      const held = body.held === true;
      if (held !== wasHeld) heldDelta += held ? 1 : -1;
      change = { meeting: { ...(isObject(before.meeting) ? before.meeting : {}), heldAt: held ? ctx.now() : null } };
    }
    patches.set(id!, { ...(patches.get(id!) ?? {}), ...change });
    return ok({ ...before, ...change });
  };
  const deleteTeamMessage: DemoAction = (request, session) => {
    const m = request.method === 'DELETE' ? TEAM_MESSAGE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous' || !findMessage(m[1]!)) return null;
    deleted.add(m[1]!);
    return ok({ deleted: true });
  };

  const shareTrust: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !TRUST_SHARE.test(bare(request.path)) || session !== 'member') return null;
    const trust = ctx.lastAnswer(session, (p) => TRUST.test(p));
    const count = isObject(trust) && typeof trust.namedCount === 'number' ? trust.namedCount : null;
    if (count === null) return ok({ error: 'trust_below_floor' }, 409);
    const message = teamMessage(session, true, { trustShare: { count } });
    add(`team:${ctx.recordedSelf(session).handle}`, session, message);
    return ok({ message: structuredClone(message) });
  };

  const supportMessage = (body: string): Json => ({
    id: newId(),
    senderRole: 'member',
    body,
    createdAt: ctx.now(),
    adminDisplayName: null,
    adminAvatar: null,
    adminEmblemColor: null,
    editedAt: null,
  });
  const writeSupport: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !SUPPORT.test(bare(request.path)) || session === 'anonymous') return null;
    const body = text(parseBody(request), 'body')?.trim();
    if (!body) return ok({ error: 'empty_message' }, 400);
    const message = supportMessage(body);
    add(`support:${session}`, session, message);
    return ok({ message: structuredClone(message) }, 201);
  };
  const actOnSupport: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? SUPPORT_ACT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const [, id, how] = m;
    const before = messageNow(id!);
    if (!before || before.senderRole !== 'member') return null;
    if (how === 'delete') {
      deleted.add(id!);
      return ok(null, 204);
    }
    const change = { body: text(parseBody(request), 'body') ?? before.body, editedAt: ctx.now() };
    patches.set(id!, { ...(patches.get(id!) ?? {}), ...change });
    return ok({ message: { ...before, ...change } });
  };

  // A member's reply in the follow-up to a report they made, shown until a reload and sent nowhere.
  const writeReport: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? REPORT_SEND.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const body = text(parseBody(request), 'body')?.trim();
    if (!body) return ok({ error: 'empty_message' }, 400);
    const message = supportMessage(body);
    add(`report:${decodeURIComponent(m[1]!)}`, session, message);
    return ok({ message: structuredClone(message) }, 201);
  };

  const threadOf = (path: string, session: DemoSession): string | null => {
    const p = bare(path);
    if (MEMBER_THREAD.test(p)) return `team:${ctx.recordedSelf(session).handle}`;
    const lead = LEAD_THREAD.exec(p);
    if (lead) return `team:${decodeURIComponent(lead[1]!)}`;
    if (SUPPORT.test(p)) return `support:${session}`;
    const report = REPORT_THREAD.exec(p);
    if (report) return `report:${decodeURIComponent(report[1]!)}`;
    return null;
  };
  const key = (m: Json) => `${new Date(String(m.createdAt)).toISOString()} ${String(m.id)}`;
  const messagesNow = (thread: string, session: DemoSession, recorded: unknown[]): Json[] => {
    const list: Json[] = [];
    for (const m of recorded) {
      if (!isObject(m) || deleted.has(m.id as string)) continue;
      list.push({ ...m, ...(patches.get(m.id as string) ?? {}) });
    }
    for (const a of added.get(thread) ?? []) {
      if (deleted.has(a.message.id as string)) continue;
      list.push({ ...structuredClone(a.message), ...(patches.get(a.message.id as string) ?? {}), ...('fromMember' in a.message ? { mine: a.by === session } : {}) });
    }
    return list.sort((a, b) => key(a).localeCompare(key(b)));
  };
  const touched = () => added.size > 0 || patches.size > 0 || deleted.size > 0;

  const threadOverlay: DemoOverlay = (request, session, response) => {
    if (!touched() || !isObject(response) || !Array.isArray(response.messages)) return response;
    const thread = threadOf(request.path, session);
    if (!thread) return response;
    const q = queryOf(request.path);
    if (q.get('beforeCreatedAt') || q.get('afterCreatedAt')) {
      return { ...response, messages: response.messages.filter((m) => !(isObject(m) && deleted.has(m.id as string))).map((m) => (isObject(m) ? { ...m, ...(patches.get(m.id as string) ?? {}) } : m)) };
    }
    return { ...response, messages: messagesNow(thread, session, response.messages) };
  };

  const recordedMessages = (session: DemoSession, path: string): { messages: Json[]; newest: Json } | null => {
    const byId = new Map<string, Json>();
    let newest: Json | null = null;
    for (const x of ctx.recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || bare(x.path) !== path || !isObject(x.response) || !Array.isArray(x.response.messages)) continue;
      if (!queryOf(x.path).get('beforeCreatedAt') && !queryOf(x.path).get('afterCreatedAt')) newest = x.response;
      for (const m of x.response.messages) if (isObject(m) && typeof m.id === 'string') byId.set(m.id, m);
    }
    return newest || byId.size > 0 ? { messages: [...byId.values()], newest: newest ?? {} } : null;
  };

  const threadPage: DemoAction = (request, session) => {
    if (request.method !== 'GET' || session === 'anonymous') return null;
    const thread = threadOf(request.path, session);
    if (!thread) return null;
    const q = queryOf(request.path);
    const after = q.get('afterCreatedAt') && q.get('afterId') ? `${new Date(q.get('afterCreatedAt')!).toISOString()} ${q.get('afterId')}` : null;
    const before = q.get('beforeCreatedAt') && q.get('beforeId') ? `${new Date(q.get('beforeCreatedAt')!).toISOString()} ${q.get('beforeId')}` : null;
    if (!after && !before) return null;
    const read = recordedMessages(session, bare(request.path));
    const newest = read?.newest;
    const all = messagesNow(thread, session, read?.messages ?? []);
    const limit = Math.max(1, Number(q.get('limit')) || 100);
    const messages = after ? all.filter((m) => key(m) > after).slice(0, limit) : all.filter((m) => key(m) < before!).slice(-limit);
    return ok({ ...(isObject(newest) ? newest : {}), messages });
  };

  const search: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !SEARCH.test(bare(request.path)) || session === 'anonymous') return null;
    const body = parseBody(request);
    const scope = body.scope;
    const handle = text(body, 'handle');
    const group = `/initiatives/${ctx.recording.initiativeId}`;
    let path: string;
    let thread: string | null;
    if (scope === 'team') [path, thread] = [`${group}/team-thread`, `team:${String(ctx.recordedSelf(session).handle)}`];
    else if (scope === 'teamThread' && handle) [path, thread] = [`${group}/team-threads/${handle}`, `team:${handle}`];
    else if (scope === 'support') [path, thread] = ['/support/messages', `support:${session}`];
    else if (scope === 'reportThread' && handle) [path, thread] = [`/support/report-threads/${handle}`, `report:${handle}`];
    else return null;
    const read = recordedMessages(session, path);
    if (!read && !(thread && added.has(thread))) return null;
    const all = thread ? messagesNow(thread, session, read?.messages ?? []) : (read?.messages ?? []);
    const newestFirst = [...all].sort((a, b) => key(b).localeCompare(key(a)));
    const scannedBackTo = newestFirst.at(-1)?.createdAt ?? null;
    if (scope === 'support' || scope === 'reportThread') {
      const query = text(body, 'query');
      if (query === null) return ok({ error: 'query_required' }, 400);
      const matches = newestFirst
        .filter((m) => typeof m.body === 'string' && matchesNeedle(m.body, query))
        .map((m) => ({ id: m.id, createdAt: m.createdAt, field: 'content', snippet: snippetAround(m.body as string, query) }));
      return ok({ matches, scanned: newestFirst.length, scannedBackTo, cursor: null });
    }
    const sealed: Json[] = [];
    const plain: Json[] = [];
    for (const m of newestFirst) {
      const words = typeof m.body === 'string' ? m.body : '';
      if (!words) continue;
      if (m.bodySealed === true) {
        sealed.push({
          id: m.id, createdAt: m.createdAt, contentSealed: words, authorType: 'participant', authorHandle: m.authorHandle ?? null,
          frankingTag: typeof m.frankingTag === 'string' ? m.frankingTag : null, authorKey: null,
        });
      } else {
        plain.push({ id: m.id, createdAt: m.createdAt, field: 'content', text: words });
      }
    }
    return ok({ matches: [], scanned: newestFirst.length, scannedBackTo, cursor: null, ...(sealed.length ? { sealed } : {}), ...(plain.length ? { plain } : {}) });
  };

  // How many conversations wait on the organizing team, counted as the server counts them: one stops
  // counting once its newest messages are opened or the team has answered it.
  const openedAt = ctx.opened;
  const threadNow = (t: Json): Json => {
    const handle = String(t.memberHandle);
    const mine = (added.get(`team:${handle}`) ?? []).filter((a) => !deleted.has(a.message.id as string));
    const last = mine.at(-1);
    const lastAt = last ? String(last.message.createdAt) : String(t.lastAt);
    const lastFromMember = last ? last.message.fromMember === true : t.lastFromMember === true;
    const opened = openedAt.get(handle);
    return { ...t, lastAt, lastFromMember, unread: lastFromMember && !(opened !== undefined && Date.parse(opened) >= Date.parse(lastAt)) };
  };
  const openedOverlay: DemoOverlay = (request, session, response) => {
    const quiet = request.token === QUIET_READ;
    const m = session === 'organizer' && request.method === 'GET' && !quiet && !hasCursor(request.path) ? LEAD_THREAD.exec(bare(request.path)) : null;
    if (m) openedAt.set(decodeURIComponent(m[1]!), ctx.now());
    return response;
  };
  const threadsOverlay: DemoOverlay = (request, _session, response) => {
    if (!THREADS.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.threads)) return response;
    const threads = response.threads.filter(isObject).map(threadNow);
    threads.sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
    return { ...response, threads };
  };
  const leadWaiting = (): number | null => {
    const list = ctx.lastAnswer('organizer', (p) => THREADS.test(p));
    if (!isObject(list) || !Array.isArray(list.threads)) return null;
    return list.threads.filter(isObject).map(threadNow).filter((t) => t.unread === true).length;
  };
  const countsOverlay: DemoOverlay = (request, session, response) => {
    if (session !== 'organizer' || !READ_MARKERS.test(bare(request.path)) || !isObject(response) || !isObject(response.unread)) return response;
    const waiting = leadWaiting();
    return waiting === null ? response : { ...response, unread: { ...response.unread, team: waiting } };
  };
  const reading: DemoAction = (request, session) => {
    if (request.method !== 'POST' || session === 'anonymous' || !READ_MARKERS.test(bare(request.path))) return null;
    const now = ctx.lastAnswer(session, (p) => READ_MARKERS.test(p));
    if (!isObject(now)) return null;
    return ok(ctx.overlaid({ method: 'GET', path: bare(request.path), token: request.token, body: null }, session, structuredClone(now)));
  };

  const tallyOverlay: DemoOverlay = (request, _session, response) => {
    if (heldDelta === 0 || !PARTICIPATION.test(bare(request.path)) || !isObject(response) || typeof response.conversationsThisWeek !== 'number') return response;
    return { ...response, conversationsThisWeek: Math.max(0, response.conversationsThisWeek + heldDelta) };
  };

  return {
    actions: [writeAsMember, replyAsLead, inviteToMeeting, actOnTeamMessage, deleteTeamMessage, shareTrust, writeSupport, actOnSupport, writeReport, search, reading],
    overlays: [openedOverlay, threadOverlay, threadsOverlay, countsOverlay, tallyOverlay],
    fallbacks: [threadPage],
  };
}
