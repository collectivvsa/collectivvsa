// In the demo: scheduling, cancelling and completing the group's strike, meeting and structure test, the
// Verified chat's own, and answering a meeting of the organizing team, each shown until a reload.
import type { DemoAction, DemoOverlay } from '../server';
import type { DemoSession } from '../recording';
import type { CommitmentReset } from '../actions';
import { bare, eachObject, isObject, ok, parseBody, text, type Channel, type DemoContext, type DemoModule, type Json } from './kit';

const SUMMARY = /^\/initiatives\/[^/]+$/;
const STRIKE_SCHEDULE = /^\/initiatives\/[^/]+\/schedule$/;
const MEETING_SCHEDULE = /^\/initiatives\/[^/]+\/meeting\/schedule$/;
const TEST_START = /^\/initiatives\/[^/]+\/test\/start$/;
const END = /^\/initiatives\/[^/]+\/(strike|meeting|test)\/(cancel|complete)$/;
const SHIFTS = /^\/initiatives\/[^/]+\/strike\/shifts$/;
const PARTICIPATION = /^\/initiatives\/[^/]+\/participation$/;
const V_SCHEDULE = /^\/initiatives\/[^/]+\/verified\/(meeting|strike)\/schedule$/;
const V_TEST_START = /^\/initiatives\/[^/]+\/verified\/test\/start$/;
const V_END = /^\/initiatives\/[^/]+\/verified\/(meeting|strike|test)\/(cancel|complete)$/;
const V_ANSWER = /^\/initiatives\/[^/]+\/verified\/(meeting|strike|test)\/answer$/;
const V_EVENTS = /^\/initiatives\/[^/]+\/verified\/events$/;
const ROOM_ANSWER = /^\/posts\/([^/]+)\/room-meeting\/answer$/;

const STRIKE_SCHEDULED = 'A strike is scheduled. See the date and details on the strike card above, and commit to join if you can.';
const MEETING_SCHEDULED = 'A meeting is scheduled. See the date and details on the meeting card above, and RSVP if you can make it.';
const TEST_STARTED = "A structure test has started. See it above, and say privately whether you're in.";

type EventKind = 'strike' | 'meeting' | 'test';
const EVENT_MARK: Record<EventKind, string> = { strike: 'strikeEvent', meeting: 'meetingEvent', test: 'testEvent' };

export function eventsModule(ctx: DemoContext & CommitmentReset): DemoModule {
  const summary: Json = {};
  const shiftsEnded = { value: false };
  const entries: Json[] = [];
  let lastTest: Json | null = null;

  const summaryRead = (session: DemoSession): Json => {
    const recorded = ctx.lastAnswer(session, (p) => SUMMARY.test(p));
    const read = ctx.overlaid({ method: 'GET', path: `/initiatives/${ctx.recording.initiativeId}`, token: null, body: null }, session, structuredClone(isObject(recorded) ? recorded : {}));
    return isObject(read) ? read : {};
  };

  const leadWords = (body: Json, field: 'reason' | 'summary'): Json => {
    const sealed = text(body, `${field}Sealed`);
    return sealed ? { content: sealed, textSealed: true, frankingTag: body.frankingTag ?? null } : { content: text(body, field) ?? '' };
  };

  const announce = (session: DemoSession, channel: Channel, content: string) => {
    const post = ctx.newPost(session, channel, { content, automated: true, notify: channel === 'posts', authorKey: null });
    if (post) ctx.addPost(session, channel, post);
  };

  const record = (session: DemoSession, channel: Channel, kind: EventKind, outcome: string, words: Json, finalTotals: Json): Json | null => {
    const post = ctx.newPost(session, channel, { ...words, [EVENT_MARK[kind]]: outcome, finalTotals });
    if (post) ctx.addPost(session, channel, post);
    return post;
  };

  const participated = (entry: Json) => {
    entries.push(entry);
    if (entry.kind === 'test' && entry.outcome === 'completed' && entry.verifiedOnly !== true) lastTest = entry;
  };

  const scheduleStrike: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !STRIKE_SCHEDULE.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const date = text(body, 'strikeDate');
    if (!date) return null;
    const before = summaryRead(session);
    if (!(before.status === 'strike_scheduled' && before.strikeDate)) {
      ctx.resetCommitments('strike');
      shiftsEnded.value = false;
      summary.checkinActive = false;
    }
    const sealed = text(body, 'strikeDetailsSealed');
    Object.assign(summary, {
      status: 'strike_scheduled',
      strikeDate: date,
      strikeEnd: text(body, 'strikeEnd'),
      strikeDetails: sealed ?? text(body, 'strikeDetails'),
      strikeDetailsSealed: sealed !== null,
      ...(typeof body.checkinEnabled === 'boolean' ? { checkinEnabled: body.checkinEnabled } : {}),
    });
    announce(session, 'posts', STRIKE_SCHEDULED);
    const now = summaryRead(session);
    return ok({
      initiativeId: ctx.recording.initiativeId,
      status: 'strike_scheduled',
      strikeDate: now.strikeDate,
      strikeEnd: now.strikeEnd ?? null,
      checkinEnabled: now.checkinEnabled === true,
      strikeDetails: now.strikeDetails ?? null,
      strikeDetailsSealed: now.strikeDetailsSealed === true,
    });
  };

  const scheduleMeeting: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !MEETING_SCHEDULE.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const date = text(body, 'meetingDate');
    if (!date) return null;
    if (!summaryRead(session).meetingDate) ctx.resetCommitments('meeting');
    const sealed = text(body, 'meetingDetailsSealed');
    Object.assign(summary, { meetingDate: date, meetingEnd: text(body, 'meetingEnd'), meetingDetails: sealed ?? text(body, 'meetingDetails'), meetingDetailsSealed: sealed !== null });
    announce(session, 'posts', MEETING_SCHEDULED);
    return ok({
      initiativeId: ctx.recording.initiativeId,
      meetingDate: date,
      meetingEnd: summary.meetingEnd ?? null,
      meetingDetails: summary.meetingDetails ?? null,
      meetingDetailsSealed: summary.meetingDetailsSealed === true,
    });
  };

  const startTest: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !TEST_START.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const sealed = text(body, 'actionSealed');
    const date = text(body, 'date');
    if (!date || (!sealed && !text(body, 'action'))) return null;
    const before = summaryRead(session);
    const test = {
      action: sealed ?? text(body, 'action'),
      ...(sealed ? { actionSealed: true } : {}),
      date,
      targetPct: typeof body.targetPct === 'number' ? body.targetPct : 60,
      workforceSize: typeof before.estimatedUnitSize === 'number' ? before.estimatedUnitSize : 0,
    };
    ctx.resetCommitments('test');
    Object.assign(summary, { majorityTest: test, testTookPartCount: 0 });
    const post = ctx.newPost(session, 'posts', { content: TEST_STARTED, automated: true, notify: true, authorKey: null });
    if (post) ctx.addPost(session, 'posts', post);
    return ok({ majorityTest: test, post });
  };

  const endEvent: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? END.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const kind = m[1] as EventKind;
    const outcome = m[2] === 'cancel' ? 'cancelled' : 'completed';
    const words = leadWords(parseBody(request), m[2] === 'cancel' ? 'reason' : 'summary');
    const now = summaryRead(session);
    const endedAt = ctx.now();
    if (kind === 'strike') {
      if (!(now.status === 'strike_scheduled' && now.strikeDate)) return ok({ error: 'no_strike_scheduled' }, 400);
      const committed = typeof now.strikeCommitmentCount === 'number' ? now.strikeCommitmentCount : 0;
      const checkedIn = now.checkinEnabled === true ? 0 : null;
      const post = record(session, 'posts', kind, outcome, words, { committed, checkedIn, tookPart: null });
      participated({ kind, outcome, endedAt, count: committed, secondCount: checkedIn, verifiedOnly: false });
      Object.assign(summary, { status: 'gathering', strikeDate: null, strikeEnd: null, strikeDetails: null, strikeDetailsSealed: false, checkinActive: false });
      ctx.resetCommitments('strike');
      shiftsEnded.value = true;
      return ok({ status: 'gathering', post });
    }
    if (kind === 'meeting') {
      if (!now.meetingDate) return ok({ error: 'no_meeting_scheduled' }, 400);
      const committed = typeof now.meetingCommitmentCount === 'number' ? now.meetingCommitmentCount : 0;
      const post = record(session, 'posts', kind, outcome, words, { committed, checkedIn: null, tookPart: null });
      participated({ kind, outcome, endedAt, count: committed, secondCount: null, verifiedOnly: false });
      Object.assign(summary, { meetingDate: null, meetingEnd: null, meetingDetails: null, meetingDetailsSealed: false });
      ctx.resetCommitments('meeting');
      return ok({ post });
    }
    if (!isObject(now.majorityTest)) return ok({ error: 'no_test_running' }, 400);
    const committed = typeof now.testCommittedCount === 'number' ? now.testCommittedCount : 0;
    const tookPart = typeof now.testTookPartCount === 'number' ? now.testTookPartCount : 0;
    const post = record(session, 'posts', kind, outcome, words, { committed, checkedIn: null, tookPart });
    participated({ kind, outcome, endedAt, count: committed, secondCount: tookPart, verifiedOnly: false });
    Object.assign(summary, { majorityTest: null, testTookPartCount: 0 });
    ctx.resetCommitments('test');
    return ok({ post });
  };

  const summaryOverlay: DemoOverlay = (request, _session, response) => {
    if (!SUMMARY.test(bare(request.path)) || !isObject(response) || Object.keys(summary).length === 0) return response;
    return { ...response, ...summary };
  };
  const shiftsOverlay: DemoOverlay = (request, _session, response) => {
    if (!shiftsEnded.value || !SHIFTS.test(bare(request.path)) || !isObject(response)) return response;
    return { ...response, shifts: [] };
  };
  const participationOverlay: DemoOverlay = (request, session, response) => {
    if (entries.length === 0 || !PARTICIPATION.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.entries)) return response;
    const canSeeVerified = session === 'organizer' || response.entries.some((e) => isObject(e) && e.verifiedOnly === true);
    const fresh = entries.filter((e) => e.verifiedOnly !== true || canSeeVerified);
    return { ...response, entries: [...response.entries, ...structuredClone(fresh)], ...(lastTest ? { lastTest: structuredClone(lastTest) } : {}) };
  };

  const verified: Partial<Record<EventKind, Json | null>> = {};
  const recordedVerified = (session: DemoSession): Json => {
    const v = ctx.lastAnswer(session, (p) => V_EVENTS.test(p));
    return isObject(v) ? v : {};
  };
  const verifiedNow = (session: DemoSession, kind: EventKind): Json | null => {
    if (kind in verified) return verified[kind] ?? null;
    const v = recordedVerified(session)[kind];
    return isObject(v) ? structuredClone(v) : null;
  };

  const scheduleVerified: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? V_SCHEDULE.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const kind = m[1] as 'meeting' | 'strike';
    const body = parseBody(request);
    const at = text(body, `${kind}Date`);
    if (!at) return null;
    const before = verifiedNow(session, kind);
    const sealed = text(body, `${kind}DetailsSealed`);
    const event: Json = {
      kind,
      at,
      end: text(body, `${kind}End`),
      details: sealed ?? text(body, `${kind}Details`),
      ...(sealed ? { detailsSealed: true } : {}),
      committedCount: before ? before.committedCount : 0,
      ...(kind === 'strike' ? { checkinActive: false, checkinStarted: false, checkinSession: null, checkedInCount: 0 } : {}),
      mine: before && isObject(before.mine) ? before.mine : { committed: false },
    };
    verified[kind] = event;
    announce(session, 'verified/posts', kind === 'meeting' ? MEETING_SCHEDULED : STRIKE_SCHEDULED);
    return ok({ [kind]: structuredClone(event) });
  };

  const startVerifiedTest: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !V_TEST_START.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const sealed = text(body, 'actionSealed');
    const date = text(body, 'date');
    if (!date || (!sealed && !text(body, 'action'))) return null;
    const workforce = summaryRead(session).estimatedUnitSize;
    const test: Json = {
      kind: 'test',
      action: sealed ?? text(body, 'action'),
      ...(sealed ? { actionSealed: true } : {}),
      date,
      targetPct: typeof body.targetPct === 'number' ? body.targetPct : 60,
      workforceSize: typeof workforce === 'number' ? workforce : 0,
      committedCount: 0,
      tookPartCount: 0,
      mine: { committed: false, tookPart: false },
    };
    verified.test = test;
    announce(session, 'verified/posts', TEST_STARTED);
    return ok({ test: structuredClone(test) });
  };

  const endVerified: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? V_END.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const kind = m[1] as EventKind;
    const event = verifiedNow(session, kind);
    if (!event) return ok({ error: 'not_found' }, 404);
    const outcome = m[2] === 'cancel' ? 'cancelled' : 'completed';
    const words = leadWords(parseBody(request), m[2] === 'cancel' ? 'reason' : 'summary');
    const committed = typeof event.committedCount === 'number' ? event.committedCount : 0;
    const tookPart = kind === 'test' && typeof event.tookPartCount === 'number' ? event.tookPartCount : null;
    const checkedIn = kind === 'strike' && typeof event.checkedInCount === 'number' ? event.checkedInCount : null;
    const post = record(session, 'verified/posts', kind, outcome, words, { committed, checkedIn, tookPart });
    participated({ kind, outcome, endedAt: ctx.now(), count: committed, secondCount: kind === 'test' ? tookPart : checkedIn, verifiedOnly: true });
    verified[kind] = null;
    return ok({ post });
  };

  const answerVerified: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? V_ANSWER.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const kind = m[1] as EventKind;
    const event = verifiedNow(session, kind);
    if (!event) return ok({ error: 'not_found' }, 404);
    const body = parseBody(request);
    const mine: Json = isObject(event.mine) ? { ...event.mine } : {};
    if (typeof body.committed === 'boolean') {
      if (body.committed !== (mine.committed === true)) event.committedCount = Math.max(0, Number(event.committedCount ?? 0) + (body.committed ? 1 : -1));
      mine.committed = body.committed;
      event.mine = mine;
      verified[kind] = event;
      return ok({ committed: body.committed, count: event.committedCount });
    }
    if (typeof body.tookPart === 'boolean') {
      if (body.tookPart !== (mine.tookPart === true)) event.tookPartCount = Math.max(0, Number(event.tookPartCount ?? 0) + (body.tookPart ? 1 : -1));
      mine.tookPart = body.tookPart;
      event.mine = mine;
      verified[kind] = event;
      return ok({ tookPart: body.tookPart, count: event.tookPartCount });
    }
    return null;
  };

  const verifiedOverlay: DemoOverlay = (request, _session, response) => {
    if (!V_EVENTS.test(bare(request.path)) || !isObject(response) || Object.keys(verified).length === 0) return response;
    const out: Json = { ...response };
    for (const kind of Object.keys(verified) as EventKind[]) out[kind] = structuredClone(verified[kind] ?? null);
    return out;
  };

  const roomAnswers = new Map<string, 'yes' | 'no'>();
  const answerRoom: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? ROOM_ANSWER.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const post = ctx.postNow(session, m[1]!);
    if (!post || !isObject(post.roomMeeting)) return null;
    roomAnswers.set(`${session} ${m[1]}`, parseBody(request).answer === 'no' ? 'no' : 'yes');
    const again = ctx.postNow(session, m[1]!);
    return ok({ roomMeeting: again?.roomMeeting ?? null });
  };
  const roomOverlay: DemoOverlay = (_request, session, response) => {
    if (roomAnswers.size === 0) return response;
    const self = ctx.recordedSelf(session);
    eachObject(response, (o) => {
      if (typeof o.id !== 'string' || !isObject(o.roomMeeting)) return;
      const answer = roomAnswers.get(`${session} ${o.id}`);
      if (!answer) return;
      const answers = (Array.isArray(o.roomMeeting.answers) ? o.roomMeeting.answers : []).filter((a) => !(isObject(a) && a.handle === self.handle));
      answers.push({ handle: self.handle, name: typeof self.username === 'string' ? self.username : self.handle, sealedName: self.name ?? null, answer });
      o.roomMeeting = { ...o.roomMeeting, answers, mine: answer };
    });
    return response;
  };

  return {
    actions: [scheduleStrike, scheduleMeeting, startTest, endEvent, scheduleVerified, startVerifiedTest, endVerified, answerVerified, answerRoom],
    overlays: [summaryOverlay, shiftsOverlay, participationOverlay, verifiedOverlay, roomOverlay],
  };
}
