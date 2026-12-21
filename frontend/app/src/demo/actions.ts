// The visitor's own actions in the demo, shown on the page until a reload and sent nowhere: saying you are
// in, signing up for a shift, agreeing, answering a poll and posting, with each other area's in its module.
import type { DemoRecording, DemoSession } from './recording';
import type { DemoAction, DemoOverlay, DemoRequest, DemoSimulation } from './server';
import { AUDIENCE, QUIET_READ, bare, eachObject, hasCursor, isObject, newId, ok, parseBody, queryOf, text, type Channel, type DemoContext, type DemoModule, type Json } from './acts/kit';
import { documentsModule } from './acts/documents';
import { postsModule } from './acts/posts';
import { conversationsModule } from './acts/conversations';
import { groupModule } from './acts/group';
import { settingsModule } from './acts/settings';
import { eventsModule } from './acts/events';
import { dataTabModule, type DataTabContext, type DemoWrite } from './acts/dataTab';

const COMMIT = /^\/initiatives\/[^/]+\/(strike|meeting|pledge|test)\/(commit|withdraw)$/;
const SHIFT = /^\/strike\/shifts\/([^/]+)\/(signup|withdraw)$/;
const SHIFT_REMOVE = /^\/strike\/shifts\/([^/]+)\/remove$/;
const TOOK_PART = /^\/initiatives\/[^/]+\/test\/took-part$/;
const AGREE = /^\/posts\/([^/]+)\/(agree|unagree)$/;
const VOTE = /^\/posts\/([^/]+)\/responses$/;
const CREATE = /^\/initiatives\/([^/]+)\/(posts|room\/posts|verified\/posts)$/;
const DELETE = /^\/posts\/([^/]+)\/delete$/;
const ONE_POST = /^\/posts\/([^/]+)$/;
const REPLIES = /^\/posts\/([^/]+)\/replies$/;
const SEARCH = /^\/initiatives\/[^/]+\/search$/;
const REFS = /^\/initiatives\/[^/]+\/references$/;
const REFS_DISMISS = /^\/initiatives\/[^/]+\/references\/dismiss$/;
const SUMMARY = /^\/initiatives\/[^/]+$/;
const SHIFTS = /^\/initiatives\/[^/]+\/strike\/shifts$/;
const FEED = /^\/initiatives\/[^/]+\/(posts|room\/posts|verified\/posts)$/;
const MARK_MS = 5 * 60 * 1000;

export type Kind = 'strike' | 'meeting' | 'pledge' | 'test';
const KINDS: Record<Kind, { mine: string; count: string; answer: string }> = {
  strike: { mine: 'strikeCommitted', count: 'strikeCommitmentCount', answer: 'committed' },
  meeting: { mine: 'meetingCommitted', count: 'meetingCommitmentCount', answer: 'committed' },
  pledge: { mine: 'pledged', count: 'pledgeCount', answer: 'pledged' },
  test: { mine: 'testCommitted', count: 'testCommittedCount', answer: 'committed' },
};

export interface CommitmentReset {
  resetCommitments(kind: Exclude<Kind, 'pledge'>): void;
}

export function demoSimulation(recording: DemoRecording): DemoSimulation {
  const lastAnswer = (session: DemoSession, test: (path: string) => boolean): unknown => {
    let found: unknown;
    for (const x of recording.exchanges) {
      if (x.session === session && x.method === 'GET' && x.status < 300 && test(bare(x.path))) found = x.response;
    }
    return found;
  };
  const recordedSelf = (session: DemoSession): Json => {
    const me = lastAnswer(session, (p) => p === '/participants/me');
    return isObject(me) ? me : {};
  };
  const recordedPost = (session: DemoSession, id: string): Json | null => {
    let mineFound: Json | null = null;
    let anyFound: Json | null = null;
    for (const x of recording.exchanges) {
      if (x.method !== 'GET') continue;
      eachObject(x.response, (o) => {
        if (o.id === id && 'agreeCount' in o) {
          anyFound = o;
          if (x.session === session) mineFound = o;
        }
      });
    }
    return mineFound ?? anyFound;
  };
  const recordedShift = (session: DemoSession, id: string): Json | null => {
    const shifts = lastAnswer(session, (p) => SHIFTS.test(p));
    const list = isObject(shifts) && Array.isArray(shifts.shifts) ? (shifts.shifts as unknown[]) : [];
    return (list.find((s) => isObject(s) && s.id === id) as Json | undefined) ?? null;
  };

  const commitMine = new Map<string, boolean>();
  const commitDelta: Record<Kind, number> = { strike: 0, meeting: 0, pledge: 0, test: 0 };
  const shiftMine = new Map<string, boolean>();
  const shiftDelta = new Map<string, number>();
  const addedShifts: { scope: string; shift: Json }[] = [];
  const removedShifts = new Set<string>();
  const tookPartMine = new Map<DemoSession, boolean>();
  let tookPartDelta = 0;
  let tookPartReset = false;
  const agreed = new Map<string, boolean>();
  const agreeDelta = new Map<string, number>();
  const votes = new Map<string, Json>();
  const voteDelta = new Map<string, { counts: Map<number, number>; responded: number }>();
  const created: { session: DemoSession; channel: Channel; post: Json }[] = [];
  const replyDelta = new Map<string, number>();

  const commitBase: Partial<Record<Kind, number>> = {};
  const resetKinds = new Set<Kind>();
  const isCommitted = (session: DemoSession, kind: Kind): boolean =>
    commitMine.get(`${session} ${kind}`) ?? (resetKinds.has(kind) ? false : recordedSelf(session)[KINDS[kind].mine] === true);
  const resetCommitments = (kind: Exclude<Kind, 'pledge'>) => {
    resetKinds.add(kind);
    commitBase[kind] = 0;
    commitDelta[kind] = 0;
    for (const key of [...commitMine.keys()]) if (key.endsWith(` ${kind}`)) commitMine.delete(key);
    if (kind === 'test') {
      tookPartMine.clear();
      tookPartDelta = 0;
      tookPartReset = true;
    }
  };
  const setCommitted = (session: DemoSession, kind: Kind, value: boolean): boolean => {
    if (isCommitted(session, kind) === value) return false;
    commitMine.set(`${session} ${kind}`, value);
    commitDelta[kind] += value ? 1 : -1;
    return true;
  };
  const recordedCount = (session: DemoSession, kind: Kind): number => {
    const summary = lastAnswer(session, (p) => p === `/initiatives/${recording.initiativeId}`);
    const n = isObject(summary) ? summary[KINDS[kind].count] : undefined;
    return typeof n === 'number' ? n : 0;
  };

  const commit: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? COMMIT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const kind = m[1] as Kind;
    const value = m[2] === 'commit';
    setCommitted(session, kind, value);
    return {
      status: 200,
      response: { [KINDS[kind].answer]: value, count: (commitBase[kind] ?? recordedCount(session, kind)) + commitDelta[kind] },
    };
  };

  const shift: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? SHIFT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const recorded = recordedShift(session, id) ?? addedShifts.find((a) => a.shift.id === id)?.shift ?? null;
    if (!recorded || removedShifts.has(id)) return null;
    const key = `${session} ${id}`;
    const was = shiftMine.get(key) ?? recorded.mine === true;
    const value = m[2] === 'signup';
    if (was !== value) {
      shiftMine.set(key, value);
      shiftDelta.set(id, (shiftDelta.get(id) ?? 0) + (value ? 1 : -1));
    }
    if (value) return { status: 200, response: { committed: setCommitted(session, 'strike', true) } };
    return { status: 200, response: {} };
  };

  // The organizing team adding and removing a strike shift, and saying you took part in a structure test,
  // each shown until a reload.
  const addShift: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !SHIFTS.test(bare(request.path)) || session === 'anonymous') return null;
    const body = parseBody(request);
    const startsAt = text(body, 'startsAt');
    const endsAt = text(body, 'endsAt');
    if (!startsAt || !endsAt) return null;
    const sealed = text(body, 'noteSealed');
    const id = newId();
    addedShifts.push({
      scope: body.scope === 'verified' ? 'verified' : 'group',
      shift: { id, startsAt, endsAt, note: sealed ?? text(body, 'note') ?? null, ...(sealed ? { noteSealed: true } : {}), count: 0, mine: false, started: false },
    });
    return ok({ id }, 201);
  };
  const removeShift: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? SHIFT_REMOVE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    removedShifts.add(m[1]!);
    return ok({});
  };
  const tookPartCount = (session: DemoSession): number => {
    const summary = lastAnswer(session, (p) => p === `/initiatives/${recording.initiativeId}`);
    const recorded = isObject(summary) && typeof summary.testTookPartCount === 'number' ? summary.testTookPartCount : 0;
    return Math.max(0, (tookPartReset ? 0 : recorded) + tookPartDelta);
  };
  const tookPart: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !TOOK_PART.test(bare(request.path)) || session === 'anonymous') return null;
    const value = parseBody(request).tookPart === true;
    const was = tookPartMine.get(session) ?? (tookPartReset ? false : recordedSelf(session).testTookPart === true);
    if (was !== value) {
      tookPartMine.set(session, value);
      tookPartDelta += value ? 1 : -1;
    }
    return ok({ tookPart: value, count: tookPartCount(session) });
  };

  const agree: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? AGREE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const base = createdPost(id) ?? recordedPost(session, id);
    if (!base) return null;
    const key = `${session} ${id}`;
    const was = agreed.get(key) ?? base.iAgreed === true;
    const value = m[2] === 'agree';
    if (was !== value) {
      agreed.set(key, value);
      agreeDelta.set(id, (agreeDelta.get(id) ?? 0) + (value ? 1 : -1));
    }
    const count = (typeof base.agreeCount === 'number' ? base.agreeCount : 0) + (agreeDelta.get(id) ?? 0);
    return { status: 200, response: { count, iAgreed: value, organizerAgreed: base.organizerAgreed === true } };
  };

  const chosen = (answer: Json | undefined): number[] => {
    if (!answer) return [];
    if (typeof answer.optionIndex === 'number') return [answer.optionIndex];
    if (Array.isArray(answer.optionIndexes)) return answer.optionIndexes.filter((n): n is number => typeof n === 'number');
    if (Array.isArray(answer.scores)) return answer.scores.flatMap((s, i) => (typeof s === 'number' && s > 0 ? [i] : []));
    return [];
  };

  const recordedVote = (post: Json): Json | undefined => {
    if (typeof post.myResponseIndex === 'number') return { optionIndex: post.myResponseIndex };
    if (Array.isArray(post.myChoiceIndexes)) return { optionIndexes: post.myChoiceIndexes };
    if (Array.isArray(post.myScores)) return { scores: post.myScores };
    return undefined;
  };

  const vote: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? VOTE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const base = createdPost(id) ?? recordedPost(session, id);
    if (!base || base.type !== 'poll') return null;
    const key = `${session} ${id}`;
    const answer = parseBody(request);
    const previous = votes.get(key) ?? recordedVote(base);
    const answeredBefore = previous !== undefined;
    const delta = voteDelta.get(id) ?? { counts: new Map<number, number>(), responded: 0 };
    for (const i of chosen(previous)) delta.counts.set(i, (delta.counts.get(i) ?? 0) - 1);
    for (const i of chosen(answer)) delta.counts.set(i, (delta.counts.get(i) ?? 0) + 1);
    if (!answeredBefore) delta.responded += 1;
    voteDelta.set(id, delta);
    votes.set(key, answer);
    return { status: 200, response: {} };
  };

  function createdPost(id: string): Json | null {
    return created.find((c) => c.post.id === id)?.post ?? null;
  }

  const ownTemplate = (session: DemoSession): Json | null => {
    const handle = recordedSelf(session).handle;
    let found: Json | null = null;
    for (const x of recording.exchanges) {
      if (x.session !== session || x.method !== 'GET') continue;
      eachObject(x.response, (o) => {
        const name = o.authorName;
        if (!found && 'agreeCount' in o && (o.authorHandle === handle || (isObject(name) && name.handle === handle))) found = o;
      });
    }
    return found;
  };

  const newPost = (session: DemoSession, channel: Channel, fields: Json): Json | null => {
    const template = ownTemplate(session);
    if (!template) return null;
    return {
      ...template,
      id: crypto.randomUUID(),
      audience: AUDIENCE[channel],
      type: 'update',
      content: null,
      textSealed: false,
      question: null,
      options: null,
      pollAnswers: null,
      maxChoices: null,
      closesAt: null,
      createdAt: new Date().toISOString(),
      editedAt: null,
      editedBy: null,
      editedByName: null,
      notify: false,
      managementResponse: false,
      postLabel: null,
      labelSealed: null,
      frankingTag: null,
      authorKey: template.authorKey ?? null,
      mentions: [],
      mentionHandles: [],
      mentionNames: [],
      replyTo: null,
      replyCount: 0,
      agreeCount: 0,
      iAgreed: false,
      iReported: false,
      organizerAgreed: false,
      hasImage: false,
      hasFile: false,
      fileName: null,
      strikeEvent: null,
      meetingEvent: null,
      testEvent: null,
      roomMeeting: null,
      documentRef: null,
      automated: false,
      threshold: null,
      finalTotals: null,
      myResponse: null,
      myResponseIndex: null,
      myChoices: null,
      myChoiceIndexes: null,
      myScores: null,
      ...fields,
    };
  };

  const create: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? CREATE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const channel = m[2] as Channel;
    const body = parseBody(request);
    if (body.image || body.file) return null;
    const isPoll = body.type === 'poll';
    const options = (body.optionsSealed ?? body.options ?? null) as unknown[] | null;
    const parentId = typeof body.replyToId === 'string' ? body.replyToId : null;
    const parent = parentId ? (createdPost(parentId) ?? recordedPost(session, parentId)) : null;
    const meeting = channel === 'room/posts' && isObject(body.meeting) ? body.meeting : null;
    const post = newPost(session, channel, {
      type: isPoll ? 'poll' : 'update',
      content: body.contentSealed ?? body.content ?? null,
      textSealed: typeof body.contentSealed === 'string' || typeof body.questionSealed === 'string',
      question: body.questionSealed ?? body.question ?? null,
      options,
      pollAnswers: isPoll ? (body.answers ?? 'one') : null,
      maxChoices: isPoll ? (body.maxChoices ?? null) : null,
      closesAt: isPoll ? (body.closesAt ?? null) : null,
      notify: body.notify === true,
      managementResponse: body.managementResponse === true,
      postLabel: body.postLabel ?? null,
      labelSealed: body.labelSealed ?? null,
      frankingTag: body.frankingTag ?? null,
      ...(typeof body.authorKey === 'string' ? { authorKey: body.authorKey } : {}),
      replyTo: parent
        ? {
            id: parent.id,
            authorType: parent.authorType,
            authorHandle: parent.authorHandle,
            fromEarlierOrganizer: parent.fromEarlierOrganizer ?? false,
            authorUsername: parent.authorUsername ?? null,
            authorName: parent.authorName ?? null,
            createdAt: parent.createdAt,
          }
        : null,
      roomMeeting: meeting
        ? {
            at: meeting.at,
            mode: meeting.mode,
            where: meeting.whereSealed ?? meeting.where ?? '',
            ...(typeof meeting.whereSealed === 'string' ? { whereSealed: true } : {}),
            answers: [],
            mine: null,
          }
        : null,
      threshold: isPoll && typeof body.threshold === 'number' ? body.threshold : null,
    });
    if (!post) return null;
    if (isPoll && session === 'organizer' && options) {
      post.tally = options.map((value, i) => ({ optionValue: value, optionIndex: i, count: 0 }));
      post.responded = 0;
    }
    created.unshift({ session, channel, post });
    if (parentId) replyDelta.set(parentId, (replyDelta.get(parentId) ?? 0) + 1);
    return { status: 201, response: structuredClone(post) };
  };

  const remove: DemoAction = (request) => {
    const m = request.method === 'POST' ? DELETE.exec(bare(request.path)) : null;
    if (!m) return null;
    const at = created.findIndex((c) => c.post.id === m[1]);
    if (at === -1) return null;
    const [gone] = created.splice(at, 1);
    const parent = isObject(gone!.post.replyTo) ? (gone!.post.replyTo.id as string) : null;
    if (parent) replyDelta.set(parent, (replyDelta.get(parent) ?? 0) - 1);
    return { status: 204, response: null };
  };

  const sessionPosts = (session: DemoSession): Map<string, Json> => {
    const byId = new Map<string, Json>();
    for (const x of recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || !Array.isArray(x.response)) continue;
      for (const p of x.response) if (isObject(p) && typeof p.id === 'string' && 'agreeCount' in p) byId.set(p.id, p);
    }
    for (const c of created) if (c.session === session) byId.set(c.post.id as string, c.post);
    return byId;
  };
  const readPost: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? ONE_POST.exec(bare(request.path)) : null;
    if (!m) return null;
    const post = sessionPosts(session).get(m[1]!);
    return post ? { status: 200, response: structuredClone(post) } : null;
  };
  const readReplies: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? REPLIES.exec(bare(request.path)) : null;
    if (!m) return null;
    const all = sessionPosts(session);
    if (!all.has(m[1]!)) return null;
    const replies = [...all.values()]
      .filter((p) => isObject(p.replyTo) && p.replyTo.id === m[1])
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return { status: 200, response: structuredClone(replies) };
  };

  const SCOPE_CHANNEL: Record<string, Channel> = { feed: 'posts', room: 'room/posts', verified: 'verified/posts' };
  const search: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !SEARCH.test(bare(request.path))) return null;
    const scope = parseBody(request).scope;
    const channel = typeof scope === 'string' ? SCOPE_CHANNEL[scope] : undefined;
    if (!channel || session === 'anonymous') return null;
    const list = new RegExp(`^/initiatives/[^/]+/${channel.replace('/', '\\/')}$`);
    const byId = new Map<string, Json>();
    for (const x of recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || !list.test(bare(x.path)) || !Array.isArray(x.response)) continue;
      for (const p of x.response) if (isObject(p) && typeof p.id === 'string') byId.set(p.id, p);
    }
    for (const c of created) if (c.session === session && c.channel === channel) byId.set(c.post.id as string, c.post);
    const posts = [...byId.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const sealed: Json[] = [];
    const plain: Json[] = [];
    for (const p of posts) {
      const common: Json = {
        id: p.id,
        createdAt: p.createdAt,
        authorType: p.authorType,
        authorHandle: p.authorHandle ?? null,
        frankingTag: p.frankingTag ?? null,
        authorKey: p.authorKey ?? null,
      };
      for (const badge of ['strikeEvent', 'meetingEvent', 'testEvent'] as const) if (typeof p[badge] === 'string') common[badge] = p[badge];
      if (p.textSealed && p.type === 'poll' && typeof p.question === 'string') {
        sealed.push({ ...common, contentSealed: p.question, field: 'question', ...(Array.isArray(p.options) ? { optionsSealed: p.options } : {}) });
      } else if (p.textSealed && typeof p.content === 'string') {
        sealed.push({ ...common, contentSealed: p.content });
      } else if (typeof p.content === 'string' && p.content) {
        plain.push({ id: p.id, createdAt: p.createdAt, field: 'content', text: p.content });
      }
    }
    return {
      status: 200,
      response: { matches: [], scanned: posts.length, scannedBackTo: posts.at(-1)?.createdAt ?? null, cursor: null, sealed, plain },
    };
  };

  const page: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? FEED.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const q = new URLSearchParams(request.path.split('?')[1] ?? '');
    const before = q.get('beforeCreatedAt') && q.get('beforeId') ? { createdAt: q.get('beforeCreatedAt')!, id: q.get('beforeId')! } : null;
    const after = q.get('afterCreatedAt') && q.get('afterId') ? { createdAt: q.get('afterCreatedAt')!, id: q.get('afterId')! } : null;
    const newest = !before && !after && q.has('limit');
    if (q.get('heads') || (!before && !after && !newest)) return null;
    const limit = Math.max(1, Number(q.get('limit')) || 40);
    const channel = m[1] as Channel;
    const list = new RegExp(`^/initiatives/[^/]+/${channel.replace('/', '\\/')}$`);
    const byId = new Map<string, Json>();
    for (const x of recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || !list.test(bare(x.path)) || !Array.isArray(x.response)) continue;
      for (const p of x.response) if (isObject(p) && typeof p.id === 'string') byId.set(p.id, p);
    }
    for (const c of created) if (c.session === session && c.channel === channel) byId.set(c.post.id as string, c.post);
    const key = (p: { createdAt?: unknown; id?: unknown }) => `${new Date(String(p.createdAt)).toISOString()} ${String(p.id)}`;
    const posts = [...byId.values()];
    let chosen: Json[];
    if (before) {
      const edge = key(before);
      chosen = posts.filter((p) => key(p) < edge).sort((a, b) => key(b).localeCompare(key(a))).slice(0, limit);
    } else if (after) {
      const edge = key(after);
      chosen = posts.filter((p) => key(p) > edge).sort((a, b) => key(a).localeCompare(key(b))).slice(0, limit).reverse();
    } else {
      chosen = posts.sort((a, b) => key(b).localeCompare(key(a))).slice(0, limit);
    }
    return { status: 200, response: structuredClone(chosen) };
  };

  const dismissedRefs = new Map<string, string>();
  const dismissReferences: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !REFS_DISMISS.test(bare(request.path)) || session === 'anonymous') return null;
    const channel = parseBody(request).channel;
    if (typeof channel !== 'string') return null;
    dismissedRefs.set(`${session} ${channel}`, new Date().toISOString());
    return { status: 200, response: { entries: [], total: 0 } };
  };
  const referencesOverlay: DemoOverlay = (request, session, response) => {
    if (!REFS.test(bare(request.path)) || !isObject(response)) return response;
    const channel = new URLSearchParams(request.path.split('?')[1] ?? '').get('channel');
    const at = channel ? dismissedRefs.get(`${session} ${channel}`) : undefined;
    if (!at) return response;
    const entries = (Array.isArray(response.entries) ? response.entries : []).filter((e) => isObject(e) && String(e.createdAt) > at);
    return { ...response, entries, total: entries.length, dismissedAt: at };
  };

  const marksOverlay: DemoOverlay = (_request, _session, response) => {
    eachObject(response, (o) => {
      if (typeof o.countsAsOf === 'string') o.countsAsOf = null;
      if (typeof o.tallyAsOf === 'string') o.tallyAsOf = null;
      if (typeof o.nextMarkInMs === 'number') o.nextMarkInMs = MARK_MS - (Date.now() % MARK_MS);
    });
    return response;
  };

  const selfOverlay: DemoOverlay = (request, session, response) => {
    if (bare(request.path) !== '/participants/me' || !isObject(response)) return response;
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const value = commitMine.get(`${session} ${kind}`) ?? (resetKinds.has(kind) ? false : undefined);
      if (value !== undefined) response[KINDS[kind].mine] = value;
    }
    const took = tookPartMine.get(session) ?? (tookPartReset ? false : undefined);
    if (took !== undefined) response.testTookPart = took;
    return response;
  };

  const summaryOverlay: DemoOverlay = (request, session, response) => {
    if (!SUMMARY.test(bare(request.path)) || !isObject(response)) return response;
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const field = KINDS[kind].count;
      const base = commitBase[kind];
      if (base !== undefined) response[field] = base + commitDelta[kind];
      else if (typeof response[field] === 'number' && commitDelta[kind] !== 0) response[field] = (response[field] as number) + commitDelta[kind];
    }
    if (tookPartReset || tookPartDelta !== 0) response.testTookPartCount = tookPartCount(session);
    return response;
  };

  const shiftsOverlay: DemoOverlay = (request, session, response) => {
    if (!SHIFTS.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.shifts)) return response;
    const scope = queryOf(request.path).get('scope') === 'verified' ? 'verified' : 'group';
    const added = addedShifts.filter((a) => a.scope === scope).map((a) => structuredClone(a.shift));
    const shifts = [...response.shifts, ...added].filter((s) => !(isObject(s) && removedShifts.has(s.id as string)));
    for (const s of shifts) {
      if (!isObject(s) || typeof s.id !== 'string') continue;
      const mine = shiftMine.get(`${session} ${s.id}`);
      if (mine !== undefined) s.mine = mine;
      const delta = shiftDelta.get(s.id) ?? 0;
      if (typeof s.count === 'number' && delta !== 0) s.count = s.count + delta;
    }
    shifts.sort((a, b) => String(isObject(a) ? a.startsAt : '').localeCompare(String(isObject(b) ? b.startsAt : '')));
    return { ...response, shifts };
  };

  const postsOverlay: DemoOverlay = (_request, session, response) => {
    if (agreeDelta.size === 0 && votes.size === 0 && replyDelta.size === 0) return response;
    eachObject(response, (o) => {
      if (typeof o.id !== 'string' || !('agreeCount' in o)) return;
      const id = o.id;
      const mineAgreed = agreed.get(`${session} ${id}`);
      if (mineAgreed !== undefined) o.iAgreed = mineAgreed;
      const delta = agreeDelta.get(id);
      if (delta && typeof o.agreeCount === 'number') o.agreeCount += delta;
      const replies = replyDelta.get(id);
      if (replies && typeof o.replyCount === 'number') o.replyCount += replies;
      const answer = votes.get(`${session} ${id}`);
      if (answer && o.type === 'poll') {
        const options = Array.isArray(o.options) ? o.options : [];
        if (typeof answer.optionIndex === 'number') {
          o.myResponseIndex = answer.optionIndex;
          o.myResponse = options[answer.optionIndex] ?? null;
        }
        if (Array.isArray(answer.optionIndexes)) {
          o.myChoiceIndexes = answer.optionIndexes;
          o.myChoices = answer.optionIndexes.map((i) => (typeof i === 'number' ? options[i] : null));
        }
        if (Array.isArray(answer.scores)) o.myScores = answer.scores;
      }
      const counted = voteDelta.get(id);
      if (counted && Array.isArray(o.tally)) {
        o.tally.forEach((entry, position) => {
          if (!isObject(entry) || typeof entry.count !== 'number') return;
          const index = typeof entry.optionIndex === 'number' ? entry.optionIndex : position;
          entry.count += counted.counts.get(index) ?? 0;
        });
        if (typeof o.responded === 'number') o.responded += counted.responded;
      }
    });
    return response;
  };

  const feedOverlay: DemoOverlay = (request, session, response) => {
    const m = FEED.exec(bare(request.path));
    if (!m || !Array.isArray(response) || hasCursor(request.path)) return response;
    const mine = created.filter((c) => c.channel === m[1] && c.session === session).map((c) => structuredClone(c.post));
    return mine.length > 0 ? [...mine, ...response] : response;
  };

  const allOverlays: DemoOverlay[] = [];
  const overlaid = (request: DemoRequest, session: DemoSession, response: unknown): unknown => {
    let out = response;
    for (const overlay of allOverlays) out = overlay(request, session, out);
    return out;
  };
  const writeLog: Array<{ session: DemoSession; write: DemoWrite }> = [];
  const logged = (action: DemoAction): DemoAction => (request, session) => {
    const answer = action(request, session);
    if (answer && request.method !== 'GET' && answer.status < 300) {
      writeLog.push({ session, write: { method: request.method, path: request.path, body: parseBody(request), at: new Date().toISOString() } });
    }
    return answer;
  };
  let readActions: DemoAction[] = [];
  let readFallbacks: DemoAction[] = [];
  const recordedAnswer = (session: DemoSession, path: string): unknown => {
    let exact: unknown;
    let near: unknown;
    for (const x of recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300) continue;
      if (x.path === path) exact = x.response;
      else if (bare(x.path) === bare(path) && !hasCursor(x.path) && !queryOf(x.path).has('heads')) near = x.response;
    }
    return exact !== undefined ? exact : near;
  };
  const ctx: DemoContext & CommitmentReset & DataTabContext = {
    writes: (session) => writeLog.filter((w) => w.session === session).map((w) => w.write),
    opened: new Map<string, string>(),
    read: (session, path) => {
      const request: DemoRequest = { method: 'GET', path, token: QUIET_READ, body: null };
      for (const action of readActions) {
        const answer = action(request, session);
        if (answer) return answer.status < 300 ? overlaid(request, session, structuredClone(answer.response)) : null;
      }
      const recorded = recordedAnswer(session, path);
      if (recorded !== undefined) return overlaid(request, session, structuredClone(recorded));
      for (const fallback of readFallbacks) {
        const answer = fallback(request, session);
        if (answer) return answer.status < 300 ? overlaid(request, session, structuredClone(answer.response)) : null;
      }
      return null;
    },
    recording,
    lastAnswer,
    recordedSelf,
    postNow: (session, id) => {
      const base = createdPost(id) ?? recordedPost(session, id);
      if (!base) return null;
      const read = overlaid({ method: 'GET', path: `/posts/${id}`, token: null, body: null }, session, structuredClone(base));
      return isObject(read) ? read : null;
    },
    newPost,
    addPost: (session, channel, post) => {
      created.unshift({ session, channel, post });
    },
    overlaid,
    now: () => new Date().toISOString(),
    resetCommitments,
  };
  const modules: DemoModule[] = [
    { actions: [commit, shift, addShift, removeShift, tookPart, agree, vote, create, remove, readPost, readReplies, search, dismissReferences], overlays: [marksOverlay, selfOverlay, summaryOverlay, shiftsOverlay, feedOverlay, postsOverlay, referencesOverlay], fallbacks: [page] },
    postsModule(ctx),
    documentsModule(ctx),
    conversationsModule(ctx),
    groupModule(ctx),
    settingsModule(ctx),
    eventsModule(ctx),
    dataTabModule(ctx),
  ];
  for (const m of modules) allOverlays.push(...(m.overlays ?? []));
  readActions = modules.flatMap((m) => m.actions ?? []);
  readFallbacks = modules.flatMap((m) => m.fallbacks ?? []);
  return {
    actions: modules.flatMap((m) => m.actions ?? []).map(logged),
    overlays: allOverlays,
    fallbacks: modules.flatMap((m) => m.fallbacks ?? []),
  };
}
