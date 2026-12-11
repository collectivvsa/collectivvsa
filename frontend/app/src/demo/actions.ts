// The visitor's own actions in the demo, shown on the page until a reload and sent nowhere: saying you are
// in, signing up for a shift, agreeing, answering a poll and posting. Each changes what the demo shows next.
import type { DemoRecording, DemoSession } from './recording';
import type { DemoAction, DemoOverlay, DemoRequest, DemoSimulation } from './server';

type Json = Record<string, unknown>;

const COMMIT = /^\/initiatives\/[^/]+\/(strike|meeting|pledge|test)\/(commit|withdraw)$/;
const SHIFT = /^\/strike\/shifts\/([^/]+)\/(signup|withdraw)$/;
const AGREE = /^\/posts\/([^/]+)\/(agree|unagree)$/;
const VOTE = /^\/posts\/([^/]+)\/responses$/;
const CREATE = /^\/initiatives\/([^/]+)\/(posts|room\/posts|verified\/posts)$/;
const DELETE = /^\/posts\/([^/]+)\/delete$/;
const ONE_POST = /^\/posts\/([^/]+)$/;
const SUMMARY = /^\/initiatives\/[^/]+$/;
const SHIFTS = /^\/initiatives\/[^/]+\/strike\/shifts$/;
const FEED = /^\/initiatives\/[^/]+\/(posts|room\/posts|verified\/posts)$/;

type Kind = 'strike' | 'meeting' | 'pledge' | 'test';
const KINDS: Record<Kind, { mine: string; count: string; answer: string }> = {
  strike: { mine: 'strikeCommitted', count: 'strikeCommitmentCount', answer: 'committed' },
  meeting: { mine: 'meetingCommitted', count: 'meetingCommitmentCount', answer: 'committed' },
  pledge: { mine: 'pledged', count: 'pledgeCount', answer: 'pledged' },
  test: { mine: 'testCommitted', count: 'testCommittedCount', answer: 'committed' },
};

type Channel = 'posts' | 'room/posts' | 'verified/posts';
const AUDIENCE: Record<Channel, string> = { posts: 'all', 'room/posts': 'leads', 'verified/posts': 'verified' };

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBody(request: DemoRequest): Json {
  if (!request.body) return {};
  try {
    const parsed: unknown = JSON.parse(request.body);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function eachObject(value: unknown, visit: (o: Json) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) eachObject(item, visit);
  } else if (isObject(value)) {
    visit(value);
    for (const item of Object.values(value)) eachObject(item, visit);
  }
}

function hasCursor(path: string): boolean {
  const q = path.indexOf('?');
  return q !== -1 && /(?:^|[?&])(before|after)/i.test(path.slice(q));
}

const bare = (path: string) => path.split('?')[0]!;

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
  const agreed = new Map<string, boolean>();
  const agreeDelta = new Map<string, number>();
  const votes = new Map<string, Json>();
  const voteDelta = new Map<string, { counts: Map<number, number>; responded: number }>();
  const created: { session: DemoSession; channel: Channel; post: Json }[] = [];
  const replyDelta = new Map<string, number>();

  const isCommitted = (session: DemoSession, kind: Kind): boolean =>
    commitMine.get(`${session} ${kind}`) ?? recordedSelf(session)[KINDS[kind].mine] === true;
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
      response: { [KINDS[kind].answer]: value, count: recordedCount(session, kind) + commitDelta[kind] },
    };
  };

  const shift: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? SHIFT.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const recorded = recordedShift(session, id);
    if (!recorded) return null;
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

  const vote: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? VOTE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const id = m[1]!;
    const base = createdPost(id) ?? recordedPost(session, id);
    if (!base || base.type !== 'poll') return null;
    const key = `${session} ${id}`;
    const answer = parseBody(request);
    const previous = votes.get(key);
    const answeredBefore = previous !== undefined || base.myResponseIndex != null || base.myChoiceIndexes != null || base.myScores != null;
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

  const create: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? CREATE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const channel = m[2] as Channel;
    const template = ownTemplate(session);
    if (!template) return null;
    const body = parseBody(request);
    if (body.image || body.file || body.meeting) return null;
    const isPoll = body.type === 'poll';
    const options = (body.optionsSealed ?? body.options ?? null) as unknown[] | null;
    const parentId = typeof body.replyToId === 'string' ? body.replyToId : null;
    const parent = parentId ? (createdPost(parentId) ?? recordedPost(session, parentId)) : null;
    const post: Json = {
      ...template,
      id: crypto.randomUUID(),
      audience: AUDIENCE[channel],
      type: isPoll ? 'poll' : 'update',
      content: body.contentSealed ?? body.content ?? null,
      textSealed: typeof body.contentSealed === 'string' || typeof body.questionSealed === 'string',
      question: body.questionSealed ?? body.question ?? null,
      options,
      pollAnswers: isPoll ? (body.answers ?? 'one') : null,
      maxChoices: isPoll ? (body.maxChoices ?? null) : null,
      closesAt: isPoll ? (body.closesAt ?? null) : null,
      createdAt: new Date().toISOString(),
      editedAt: null,
      editedBy: null,
      editedByName: null,
      notify: body.notify === true,
      managementResponse: body.managementResponse === true,
      postLabel: body.postLabel ?? null,
      labelSealed: body.labelSealed ?? null,
      frankingTag: body.frankingTag ?? null,
      authorKey: body.authorKey ?? template.authorKey ?? null,
      mentions: [],
      mentionHandles: [],
      mentionNames: [],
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
      threshold: isPoll && typeof body.threshold === 'number' ? body.threshold : null,
      finalTotals: null,
      myResponse: null,
      myResponseIndex: null,
      myChoices: null,
      myChoiceIndexes: null,
      myScores: null,
    };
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

  const readCreated: DemoAction = (request) => {
    const m = request.method === 'GET' ? ONE_POST.exec(bare(request.path)) : null;
    const post = m ? createdPost(m[1]!) : null;
    return post ? { status: 200, response: structuredClone(post) } : null;
  };

  const selfOverlay: DemoOverlay = (request, session, response) => {
    if (bare(request.path) !== '/participants/me' || !isObject(response)) return response;
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const value = commitMine.get(`${session} ${kind}`);
      if (value !== undefined) response[KINDS[kind].mine] = value;
    }
    return response;
  };

  const summaryOverlay: DemoOverlay = (request, _session, response) => {
    if (!SUMMARY.test(bare(request.path)) || !isObject(response)) return response;
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const field = KINDS[kind].count;
      if (typeof response[field] === 'number' && commitDelta[kind] !== 0) response[field] = (response[field] as number) + commitDelta[kind];
    }
    return response;
  };

  const shiftsOverlay: DemoOverlay = (request, session, response) => {
    if (!SHIFTS.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.shifts)) return response;
    for (const s of response.shifts) {
      if (!isObject(s) || typeof s.id !== 'string') continue;
      const mine = shiftMine.get(`${session} ${s.id}`);
      if (mine !== undefined) s.mine = mine;
      const delta = shiftDelta.get(s.id) ?? 0;
      if (typeof s.count === 'number' && delta !== 0) s.count = s.count + delta;
    }
    return response;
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

  return {
    actions: [commit, shift, agree, vote, create, remove, readCreated],
    overlays: [selfOverlay, summaryOverlay, shiftsOverlay, feedOverlay, postsOverlay],
  };
}
