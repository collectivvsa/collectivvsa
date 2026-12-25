// The demo's Data tab. It lists the recorded group as the server listed it, with what the visitor wrote,
// answered or changed here added the way the server would add it, until a reload.
import type { DemoAction } from '../server';
import type { DemoSession } from '../recording';
import { bare, isObject, ok, queryOf, type DemoContext, type DemoModule, type Json } from './kit';
import { DATA_PAGE_SIZE, copyKey, dateField, enc, encIfPresent, fieldOf, finished, hiddenFromYou, notStored, openable, titleKey, visible, yesNo, type DataRecord, type Field } from './dataFields';
import { sealedNote } from './dataPosts';
import { SEALED_NAME_LABEL, areasField, coverageField, detailsField, inviteEndingField, joiningFields, majorityTestField, organizingMetaOf, ownDisplayFields, ownOrganizingFields, shiftField, verifiedEventRecord } from './dataGroup';
import { agreementRecord, answerOf, ownVoteRecord, postRecord, tallyRecord, type Reader } from './dataPosts';
import { blockedRecord, bookmarkRecord, documentRecord, nominationRecord, reportRecord, suggestionRecord, supportRecord, teamMessageRecord, type SupportKind } from './dataShared';

const INVENTORY = /^\/initiatives\/[^/]+\/data$/;
const CATEGORY_PAGE = /^\/initiatives\/[^/]+\/data\/category\/([^/]+)$/;
const KEY_VIEW = /^\/initiatives\/[^/]+\/data\/key\/(1|2|e2ee)$/;

export interface Section {
  category: Json;
  lead: DataRecord[];
  items: DataRecord[];
  tail: DataRecord[];
}

export interface DemoWrite {
  method: string;
  path: string;
  body: Json;
  at: string;
}

export interface DataTabContext extends DemoContext {
  writes(session: DemoSession): DemoWrite[];
}

const FIVE_MINUTES = 5 * 60 * 1000;
const countsFrom = (at: string): string => new Date(Math.ceil(Date.parse(at) / FIVE_MINUTES) * FIVE_MINUTES).toISOString();
const cutoff = (now: string): number => Math.floor(Date.parse(now) / FIVE_MINUTES) * FIVE_MINUTES;

const VERIFIED_EVENT_TITLES = new Set(['data.inv.verified.meetingTitle', 'data.inv.verified.strikeTitle', 'data.inv.verified.testTitle', 'data.inv.verified.withheldTitle']);
const DESCRIPTIONS: Record<string, [string, string]> = {
  posts: ['data.inv.posts.description.base', 'data.inv.posts.description.loadOlder'],
  room: ['data.inv.room.description.base', 'data.inv.room.description.loadOlder'],
  verified: ['data.inv.verified.description.base', 'data.inv.room.description.loadOlder'],
};

function split(category: Json, records: DataRecord[], recordedHasMore: boolean): Omit<Section, 'category'> {
  const key = String(category.key);
  const untitled = (r: DataRecord) => titleKey(r) === null;
  let lead: DataRecord[] = [];
  let tail: DataRecord[] = [];
  let rest = records;
  const leadWhile = (test: (r: DataRecord) => boolean) => {
    let n = 0;
    while (n < rest.length && test(rest[n]!)) n += 1;
    lead = rest.slice(0, n);
    rest = rest.slice(n);
  };
  const tailWhile = (test: (r: DataRecord) => boolean) => {
    let n = rest.length;
    while (n > 0 && test(rest[n - 1]!)) n -= 1;
    tail = rest.slice(n);
    rest = rest.slice(0, n);
  };
  if (key === 'verified') leadWhile((r) => VERIFIED_EVENT_TITLES.has(titleKey(r) ?? ''));
  else if (key === 'poll_votes') leadWhile((r) => titleKey(r) === 'data.inv.pollVotes.othersTitle');
  else if (key === 'agreements') leadWhile((r) => titleKey(r) === 'data.inv.agreements.othersTitle');
  else if (key === 'team_thread') tailWhile(untitled);
  else if (key === 'bookmarks') {
    tailWhile((r) => (untitled(r) && !fieldOf(r, 'data.inv.field.name')) || ['data.inv.bookmarks.roomWithheldTitle', 'data.inv.bookmarks.verifiedWithheldTitle'].includes(titleKey(r) ?? ''));
  } else if (key === 'documents') leadWhile((r) => titleKey(r) === 'data.inv.documents.othersSuggestionsTitle');
  else if (key === 'support') leadWhile((r) => ['data.inv.support.othersTitle', 'data.inv.support.ownTitle', 'data.inv.support.teamNoteTitle'].includes(titleKey(r) ?? ''));
  else if (key === 'reports') leadWhile((r) => titleKey(r) === 'data.inv.reports.othersTitle');
  else if (key === 'participants' && recordedHasMore) {
    lead = rest.slice(0, rest.length - DATA_PAGE_SIZE);
    rest = rest.slice(lead.length);
  }
  return { lead, items: rest, tail };
}

const indexOf = (record: DataRecord, label: string): number => (record.fields as Field[]).findIndex((f) => copyKey(f.label) === label);

export function dataTabModule(ctx: DataTabContext): DemoModule {
  const initiative = ctx.recording.initiativeId;
  const group = `/initiatives/${initiative}`;

  const recordedCache = new Map<DemoSession, Section[] | null>();
  const recordedPage = (session: DemoSession, key: string, cursor: string): Json | null => {
    for (const x of ctx.recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || bare(x.path) !== `${group}/data/category/${key}`) continue;
      if (queryOf(x.path).get('cursor') === cursor && isObject(x.response)) return x.response;
    }
    return null;
  };
  const recordedSections = (session: DemoSession): Section[] | null => {
    if (recordedCache.has(session)) return recordedCache.get(session)!;
    const inventory = structuredClone(ctx.lastAnswer(session, (p) => INVENTORY.test(p)));
    let sections: Section[] | null = null;
    if (isObject(inventory) && Array.isArray(inventory.categories)) {
      sections = inventory.categories.filter(isObject).map((category) => {
        const first = Array.isArray(category.records) ? (category.records as DataRecord[]) : [];
        const pagination = isObject(category.pagination) ? category.pagination : null;
        const parts = split(category, first, pagination?.hasMore === true);
        let cursor = pagination?.hasMore === true && typeof pagination.cursor === 'string' ? pagination.cursor : null;
        while (cursor) {
          const page = recordedPage(session, String(category.key), cursor);
          if (!page || !Array.isArray(page.records)) break;
          parts.items.push(...structuredClone(page.records as DataRecord[]));
          const next = isObject(page.pagination) ? page.pagination : page;
          cursor = next.hasMore === true && typeof next.cursor === 'string' ? next.cursor : null;
        }
        const rest: Json = { ...category };
        delete rest.records;
        return { category: rest, ...parts };
      });
    }
    recordedCache.set(session, sections);
    return sections;
  };

  const reader = (session: DemoSession): Reader => ({ participant: session !== 'organizer', handle: String(ctx.recordedSelf(session).handle ?? '') });
  const readNow = (session: DemoSession, path: string): unknown => ctx.read(session, path);
  const recordedPosts = (session: DemoSession, channel: string): Map<string, Json> => {
    const byId = new Map<string, Json>();
    const list = `${group}/${channel}`;
    for (const x of ctx.recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || bare(x.path) !== list || !Array.isArray(x.response)) continue;
      for (const p of x.response) if (isObject(p) && typeof p.id === 'string') byId.set(p.id, p);
    }
    return byId;
  };
  const CHANNELS: Array<[string, string]> = [['posts', 'posts'], ['room', 'room/posts'], ['verified', 'verified/posts']];
  const readsChannel = (sections: Section[], audience: unknown): boolean => {
    const key = audience === 'leads' ? 'room' : audience === 'verified' ? 'verified' : 'posts';
    const s = sections.find((x) => x.category.key === key);
    return !!s && !withheldForm(s);
  };
  const withheldForm = (s: Section): boolean => [...s.lead, ...s.items].some((r) => ['data.inv.room.withheldTitle', 'data.inv.verified.withheldTitle'].includes(titleKey(r) ?? ''));
  const postsNow = (session: DemoSession): Array<{ channel: string; before: Json | null; now: Json }> => {
    const out: Array<{ channel: string; before: Json | null; now: Json }> = [];
    for (const [, channel] of CHANNELS) {
      const recorded = recordedPosts(session, channel);
      for (const [id, before] of recorded) {
        const now = ctx.postNow(session, id);
        if (now) out.push({ channel, before, now });
      }
      const newest = readNow(session, `${group}/${channel}`);
      for (const p of Array.isArray(newest) ? newest.filter(isObject) : []) {
        if (typeof p.id === 'string' && !recorded.has(p.id)) out.push({ channel, before: null, now: ctx.postNow(session, p.id) ?? p });
      }
    }
    return out;
  };
  const lastWrite = (session: DemoSession, test: (w: DemoWrite) => boolean): DemoWrite | null =>
    ctx.writes(session).filter(test).at(-1) ?? null;

  const section = (sections: Section[], key: string) => sections.find((s) => s.category.key === key);
  const recordAt = (s: Section, i: number): DataRecord | undefined => s.items[i];
  const posted = (r: DataRecord): string | null => {
    const f = fieldOf(r, 'data.inv.field.posted');
    return f && typeof f.value === 'string' ? f.value : null;
  };
  const recordOfPost = (s: Section, p: Json, reading: Reader): number => {
    const when = new Date(String(p.createdAt)).toISOString();
    const shaped = postRecord(p, reading);
    const who = (shaped.title as Json).params as Json;
    return s.items.findIndex((r) => posted(r) === when && isObject(r.title) && JSON.stringify((r.title.params as Json).who) === JSON.stringify(who.who));
  };
  const openedText = (r: DataRecord, label: string): string | null => {
    const f = fieldOf(r, label);
    return f && isObject(f.opens) && typeof f.opens.sealed === 'string' ? f.opens.sealed : null;
  };

  const patchPosts = (session: DemoSession, sections: Section[], posts: ReturnType<typeof postsNow>) => {
    const reading = reader(session);
    for (const [key, channel] of CHANNELS) {
      const s = section(sections, key);
      if (!s || withheldForm(s)) continue;
      const fresh: Json[] = [];
      for (const entry of posts) {
        if (entry.channel !== channel) continue;
        if (!entry.before) {
          fresh.push(entry.now);
          continue;
        }
        const was = JSON.stringify(postRecord(entry.before, reading));
        const is = postRecord(entry.now, reading);
        if (JSON.stringify(is) === was) continue;
        const at = recordOfPost(s, entry.before, reading);
        if (at !== -1) s.items[at] = postRecord(entry.now, reading, recordAt(s, at));
      }
      if (fresh.length === 0) continue;
      fresh.sort((a, b) => `${String(b.createdAt)} ${String(b.id)}`.localeCompare(`${String(a.createdAt)} ${String(a.id)}`));
      s.items.unshift(...fresh.map((p) => postRecord(p, reading)));
      const note = s.category.note;
      if (isObject(note) && isObject(note.params) && typeof note.params.count === 'number') {
        s.category.note = { ...note, params: { ...note.params, count: note.params.count + fresh.length } };
      }
      const words = DESCRIPTIONS[key];
      if (words) s.category.description = s.items.length > DATA_PAGE_SIZE ? [...words] : words[0];
    }
  };

  const patchVotes = (session: DemoSession, sections: Section[], posts: ReturnType<typeof postsNow>) => {
    const s = section(sections, 'poll_votes');
    if (!s) return;
    const polls = posts.filter((e) => e.now.type === 'poll' && (e.now.audience === 'all' || e.now.audience === 'verified'));
    const reads = (p: Json) => readsChannel(sections, p.audience);
    if (session === 'organizer') {
      for (const entry of polls) {
        if (!entry.before) {
          s.items.push(tallyRecord(entry.now, reads(entry.now)));
          continue;
        }
        const was = tallyRecord(entry.before, reads(entry.before));
        const is = tallyRecord(entry.now, reads(entry.now));
        if (JSON.stringify(was) === JSON.stringify(is)) continue;
        const at = s.items.findIndex((r) => JSON.stringify(r) === JSON.stringify(was));
        if (at !== -1) s.items[at] = is;
      }
      return;
    }
    const keyed: Array<{ key: string; record: DataRecord }> = [];
    const keyOf = (p: Json) => `${new Date(String(p.createdAt)).toISOString()} ${String(p.id)}`;
    const bySealed = new Map(polls.map((e) => [String(e.now.question), e.now]));
    for (const r of s.items) {
      const poll = bySealed.get(openedText(r, 'data.inv.field.poll') ?? '');
      keyed.push({ key: poll ? keyOf(poll) : '', record: r });
    }
    for (const entry of polls) {
      const answer = answerOf(entry.now);
      if (!answer || JSON.stringify(answer) === JSON.stringify(entry.before ? answerOf(entry.before) : null)) continue;
      const id = String(entry.now.id);
      const vote = lastWrite(session, (w) => w.method === 'POST' && bare(w.path) === `/posts/${id}/responses`);
      const record = ownVoteRecord(entry.now, vote?.at ?? ctx.now(), reads(entry.now));
      const at = keyed.findIndex((k) => k.key === keyOf(entry.now));
      if (at !== -1) keyed[at] = { key: keyOf(entry.now), record };
      else keyed.push({ key: keyOf(entry.now), record });
    }
    keyed.sort((a, b) => a.key.localeCompare(b.key));
    s.items = keyed.map((k) => k.record);
    if (s.items.length > 0 && s.category.note === 'data.inv.pollVotes.participantEmptyNote') delete s.category.note;
  };

  const patchAgreements = (session: DemoSession, sections: Section[], posts: ReturnType<typeof postsNow>) => {
    const s = section(sections, 'agreements');
    if (!s) return;
    const changed = posts.filter((e) => (e.before ? e.before.iAgreed === true : false) !== (e.now.iAgreed === true));
    if (changed.length === 0) return;
    if (session === 'organizer') {
      const record = s.items[0] ?? s.lead[0];
      const at = record ? indexOf(record, 'data.inv.field.total-agreements-recorded') : -1;
      if (!record || at === -1) return;
      const delta = changed.reduce((n, e) => n + (e.now.iAgreed === true ? 1 : -1), 0);
      const fields = [...(record.fields as Field[])];
      fields[at] = visible('data.inv.field.total-agreements-recorded', String(Number((fields[at] as Field).value) + delta));
      record.fields = fields;
      return;
    }
    const sealedOf = (p: Json) => String(p.type === 'poll' ? p.question : p.content);
    const byText = new Map(posts.map((e) => [sealedOf(e.now), e.now]));
    let keyed = s.items.map((record) => {
      const post = byText.get(openedText(record, 'data.inv.field.you-agreed-with') ?? '');
      return { id: post ? String(post.id) : '', record };
    });
    for (const entry of changed) {
      const id = String(entry.now.id);
      keyed = keyed.filter((k) => k.id !== id);
      if (entry.now.iAgreed === true) {
        const write = lastWrite(session, (w) => w.method === 'POST' && bare(w.path) === `/posts/${id}/agree`);
        keyed.push({ id, record: agreementRecord(entry.now, write?.at ?? ctx.now(), readsChannel(sections, entry.now.audience)) });
      }
    }
    keyed.sort((a, b) => a.id.localeCompare(b.id));
    s.items = keyed.map((k) => k.record);
    if (s.items.length > 0 && s.category.note === 'data.inv.agreements.participantEmptyNote') delete s.category.note;
    if (s.items.length === 0 && !s.category.note) s.category.note = 'data.inv.agreements.participantEmptyNote';
  };

  const patchCommitments = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'commitments');
    const record = s?.lead[0] ?? s?.items[0];
    if (!s || !record) return;
    const me = readNow(session, '/participants/me');
    const summary = readNow(session, group);
    if (!isObject(me) || !isObject(summary)) return;
    const recordedMe = ctx.recordedSelf(session);
    const fields = [...(record.fields as Field[])];
    const put = (label: string, field: Field) => {
      const at = fields.findIndex((f) => copyKey(f.label) === label);
      if (at !== -1) fields[at] = field;
    };
    const answer = (yesLabel: string, whenLabel: string, now: boolean, before: boolean, kind: string, encrypted: boolean) => {
      if (now === before) return;
      const at = fields.findIndex((f) => copyKey(f.label) === yesLabel);
      if (at === -1) return;
      fields[at] = { ...visible(yesLabel, now ? 'Yes' : 'No'), ...(now ? { deletedOnLeave: true } : {}) };
      const next = fields[at + 1];
      if (next && copyKey(next.label) === whenLabel) fields.splice(at + 1, 1);
      if (now) {
        const write = lastWrite(session, (w) => w.method === 'POST' && new RegExp(`/${kind}/commit$`).test(bare(w.path)));
        const when = dateField(whenLabel, write?.at ?? ctx.now());
        fields.splice(at + 1, 0, { ...(encrypted ? { ...when, encKey: 1 } : when), deletedOnLeave: true });
      }
    };
    answer('data.inv.field.you-committed-to-the-strike', 'data.inv.field.when-you-committed-to-the-strike', me.strikeCommitted === true, recordedMe.strikeCommitted === true, 'strike', false);
    answer('data.inv.field.you-rsvpd-to-the-meeting', 'data.inv.field.when-you-rsvpd', me.meetingCommitted === true, recordedMe.meetingCommitted === true, 'meeting', true);
    answer('data.inv.field.you-pledged-support', 'data.inv.field.when-you-pledged', me.pledged === true, recordedMe.pledged === true, 'pledge', true);
    const totals: Array<[string, string]> = session === 'organizer'
      ? [['data.inv.field.strike-commitments-count-only', 'strikeCommitmentCount'], ['data.inv.field.meeting-rsvps-count-only', 'meetingCommitmentCount'], ['data.inv.field.authorization-pledges-count-only', 'pledgeCount']]
      : [['data.inv.field.total-strike-commitments', 'strikeCommitmentCount'], ['data.inv.field.total-meeting-rsvps', 'meetingCommitmentCount'], ['data.inv.field.total-pledges', 'pledgeCount']];
    for (const [label, count] of totals) if (typeof summary[count] === 'number') put(label, visible(label, String(summary[count])));
    const testAnswer = (yesLabel: string, fromLabel: string, now: boolean, before: boolean, test: (w: DemoWrite) => boolean): number => {
      if (now === before) return 0;
      const at = fields.findIndex((f) => copyKey(f.label) === yesLabel);
      if (at === -1) return 0;
      fields[at] = { ...visible(yesLabel, now ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no'), ...(now ? { deletedOnLeave: true } : {}) };
      const next = fields[at + 1];
      if (next && copyKey(next.label) === fromLabel) fields.splice(at + 1, 1);
      if (!now) return before ? -1 : 0;
      const from = countsFrom(lastWrite(session, test)?.at ?? ctx.now());
      fields.splice(at + 1, 0, { ...dateField(fromLabel, from, 'data.inv.fieldNote.rounded-up-to-the-next-five-minute-update'), deletedOnLeave: true });
      return Date.parse(from) <= cutoff(ctx.now()) ? 1 : 0;
    };
    const inDelta = testAnswer('data.inv.field.you-said-you-are-in', 'data.inv.field.counted-from-you-are-in', me.testCommitted === true, recordedMe.testCommitted === true,
      (w) => w.method === 'POST' && /\/test\/commit$/.test(bare(w.path)));
    const didDelta = testAnswer('data.inv.field.you-said-you-did-it', 'data.inv.field.counted-from-you-did-it', me.testTookPart === true, recordedMe.testTookPart === true,
      (w) => w.method === 'POST' && /\/test\/took-part$/.test(bare(w.path)) && w.body.tookPart === true);
    const total = (label: string, delta: number) => {
      const at = fields.findIndex((f) => copyKey(f.label) === label);
      if (at !== -1 && delta !== 0) fields[at] = visible(label, String(Math.max(0, Number((fields[at] as Field).value) + delta)));
    };
    total('data.inv.field.total-said-they-are-in', inDelta);
    total('data.inv.field.total-said-they-did-it', didDelta);
    record.fields = fields;
  };

  const built = new Map<DemoSession, { key: string; sections: Section[] | null }>();
  const recordedAll = (session: DemoSession, path: string, key: string): Map<string, Json> => {
    const byId = new Map<string, Json>();
    for (const x of ctx.recording.exchanges) {
      if (x.session !== session || x.method !== 'GET' || x.status >= 300 || bare(x.path) !== path) continue;
      const list = isObject(x.response) ? x.response[key] : null;
      for (const o of Array.isArray(list) ? list.filter(isObject) : []) if (typeof o.id === 'string') byId.set(o.id, o);
    }
    return byId;
  };
  const recordedPaths = (session: DemoSession, shape: RegExp): string[] =>
    [...new Set(ctx.recording.exchanges.filter((x) => x.session === session && x.method === 'GET' && shape.test(bare(x.path))).map((x) => bare(x.path)))];
  const sentOf = (r: DataRecord, label = 'data.inv.field.sent'): string | null => {
    const f = fieldOf(r, label);
    return f && typeof f.value === 'string' ? f.value : null;
  };
  const iso = (v: unknown) => new Date(String(v)).toISOString();
  const deletedIds = (session: DemoSession, shape: RegExp): Set<string> =>
    new Set(ctx.writes(session).map((w) => shape.exec(bare(w.path))?.[1]).filter((id): id is string => !!id));
  const countNote = (s: Section, countKey: string, emptyKey: string | null) => {
    const n = s.items.length;
    s.category.note = n === 0 && emptyKey ? emptyKey : { key: countKey, params: { count: n } };
  };

  const patchTeamThread = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'team_thread');
    if (!s) return;
    const team = session === 'organizer';
    const self = ctx.recordedSelf(session);
    const deleted = deletedIds(session, /^\/team-messages\/([^/]+)$/);
    const threads = team
      ? recordedPaths(session, /^\/initiatives\/[^/]+\/team-threads\/[^/]+$/).map((p) => ({ path: p, handle: decodeURIComponent(p.split('/').pop()!) }))
      : [{ path: `${group}/team-thread`, handle: String(self.handle) }];
    for (const thread of threads) {
      const before = recordedAll(session, thread.path, 'messages');
      const read = readNow(session, thread.path);
      const now = isObject(read) && Array.isArray(read.messages) ? read.messages.filter(isObject) : [];
      const memberField = (r: DataRecord) => fieldOf(r, 'data.inv.field.member');
      const inThread = (r: DataRecord) => !team || memberField(r)?.value === thread.handle;
      const own = s.items.find((r) => inThread(r) && memberField(r));
      const fromMember = [...before.values(), ...now].find((m) => m.fromMember === true && isObject(m.authorSealedName));
      const name = own ? (memberField(own)!.opens ?? null) : (fromMember?.authorSealedName ?? (team ? null : self.name));
      const who = { handle: thread.handle, name };
      const at = (m: Json) => s.items.findIndex((r) => inThread(r) && sentOf(r) === iso(m.createdAt));
      for (const id of deleted) {
        const gone = before.get(id);
        const i = gone ? at(gone) : -1;
        if (i !== -1) s.items.splice(i, 1);
      }
      for (const m of now) {
        const answered = lastWrite(session, (w) => w.method === 'POST' && bare(w.path) === `/team-messages/${String(m.id)}/rsvp`)?.at ?? null;
        const i = at(m);
        const was = before.get(String(m.id));
        if (i !== -1 && was) {
          const record = teamMessageRecord(m, who, team, s.items[i], answered);
          if (JSON.stringify(record) !== JSON.stringify(teamMessageRecord(was, who, team, s.items[i]))) s.items[i] = record;
        } else if (i === -1 && !was) {
          const record = teamMessageRecord(m, who, team);
          let last = -1;
          s.items.forEach((r, k) => { if (inThread(r)) last = k; });
          s.items.splice(last === -1 ? s.items.length : last + 1, 0, record);
        }
      }
    }
    if (s.items.length > 0 && s.category.note === 'data.inv.teamThread.emptyNote') delete s.category.note;
  };

  const patchSupport = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'support');
    if (!s) return;
    const participant = session !== 'organizer';
    const conversations: Array<{ path: string; kind: SupportKind }> = [
      { path: '/support/messages', kind: 'contact' },
      ...recordedPaths(session, /^\/support\/report-threads\/[^/]+$/).map((path) => ({ path, kind: 'report' as const })),
    ];
    const deleted = deletedIds(session, /^\/support\/messages\/([^/]+)\/delete$/);
    const conversationOf = (kind: SupportKind) => (kind === 'report' ? 'data.inv.fieldValue.about-a-report-you-filed' : 'data.inv.fieldValue.contact-us');
    let changed = false;
    for (const c of conversations) {
      const before = recordedAll(session, c.path, 'messages');
      const read = readNow(session, c.path);
      const now = isObject(read) && Array.isArray(read.messages) ? read.messages.filter(isObject) : [];
      const at = (m: Json) => s.items.findIndex((r) => sentOf(r) === iso(m.createdAt) && fieldOf(r, 'data.inv.field.conversation')?.value === conversationOf(c.kind));
      for (const id of deleted) {
        const gone = before.get(id);
        const i = gone ? at(gone) : -1;
        if (i !== -1) { s.items.splice(i, 1); changed = true; }
      }
      for (const m of now) {
        const i = at(m);
        const was = before.get(String(m.id));
        if (i !== -1 && was) {
          const record = supportRecord(m, c.kind, participant, s.items[i]);
          if (JSON.stringify(record) !== JSON.stringify(supportRecord(was, c.kind, participant, s.items[i]))) { s.items[i] = record; changed = true; }
        } else if (i === -1 && !was) {
          s.items.push(supportRecord(m, c.kind, participant));
          changed = true;
        }
      }
    }
    if (changed) s.items.sort((a, b) => String(sentOf(a)).localeCompare(String(sentOf(b))));
  };

  const patchReports = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'reports');
    if (!s) return;
    const filed = new Map<string, DemoWrite>();
    for (const w of ctx.writes(session)) {
      const m = w.method === 'POST' ? /^\/posts\/([^/]+)\/report$/.exec(bare(w.path)) : null;
      if (m && !filed.has(m[1]!)) filed.set(m[1]!, w);
    }
    if (filed.size === 0) return;
    for (const [id, w] of filed) {
      const post = ctx.postNow(session, id);
      if (post) s.items.unshift(reportRecord(post, w.body, w.at, session !== 'organizer'));
    }
    countNote(s, 'data.inv.reports.note.count', 'data.inv.reports.note.empty');
  };

  const patchDocuments = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'documents');
    if (!s) return;
    const docWrites = ctx.writes(session).some((w) => /^\/(initiatives\/[^/]+\/)?documents(\/|$)/.test(bare(w.path)));
    if (!docWrites) return;
    const organizer = session === 'organizer';
    const listRead = readNow(session, `${group}/documents`);
    const list = Array.isArray(listRead) ? listRead.filter(isObject) : [];
    const docs = list.map((d) => {
      const full = readNow(session, `/documents/${String(d.id)}`);
      return isObject(full) && typeof full.id === 'string' ? full : d;
    }).sort((a, b) => `${String(b.createdAt)} ${String(b.id)}`.localeCompare(`${String(a.createdAt)} ${String(a.id)}`));
    const suggestions: Array<{ s: Json; doc: Json }> = [];
    for (const d of docs) {
      const read = readNow(session, `/documents/${String(d.id)}/suggestions`);
      for (const sg of isObject(read) && Array.isArray(read.suggestions) ? read.suggestions.filter(isObject) : []) suggestions.push({ s: sg, doc: d });
    }
    suggestions.sort((a, b) => String(b.s.createdAt).localeCompare(String(a.s.createdAt)));
    const isDoc = (r: DataRecord) => !!fieldOf(r, 'data.inv.field.revision');
    const recordedDocs = s.items.filter(isDoc);
    const recordedSuggestions = s.items.filter((r) => !isDoc(r));
    const docRecords = docs.map((d) => {
      const kept = recordedDocs.find((r) => sentOf(r, 'data.inv.field.created') === iso(d.createdAt));
      const built = documentRecord(d);
      return kept && JSON.stringify(built) === JSON.stringify(documentRecord({ ...d, ...recordedDocOf(session, String(d.id)) })) ? kept : built;
    });
    const suggestionRecords = suggestions.map(({ s: sg, doc }) =>
      recordedSuggestions.find((r) => sentOf(r, 'data.inv.field.suggested') === iso(sg.createdAt)) ?? suggestionRecord(sg, doc, organizer, readsChannel(sections, doc.verifiedOnly === true ? 'verified' : 'all')));
    s.items = [...docRecords, ...suggestionRecords];
    countNote(s, 'data.inv.documents.note.count', organizer ? 'data.inv.documents.note.emptyOrganizer' : 'data.inv.documents.note.emptyMember');
  };
  const recordedDocOf = (session: DemoSession, id: string): Json => {
    let found: Json = {};
    for (const x of ctx.recording.exchanges) {
      if (x.session === session && x.method === 'GET' && bare(x.path) === `/documents/${id}` && isObject(x.response)) found = x.response;
    }
    return found;
  };

  const patchBookmarks = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'bookmarks');
    if (!s || !ctx.writes(session).some((w) => /^\/posts\/[^/]+\/bookmark(\/delete)?$/.test(bare(w.path)))) return;
    const participant = session !== 'organizer';
    const bars = [`${group}/bookmarks`, ...(readsChannel(sections, 'leads') ? [`${group}/room/bookmarks`] : []), ...(readsChannel(sections, 'verified') ? [`${group}/verified/bookmarks`] : [])];
    const marks = bars.flatMap((path) => {
      const read = readNow(session, path);
      return isObject(read) && Array.isArray(read.bookmarks) ? read.bookmarks.filter(isObject) : [];
    }).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    s.items = marks.map((b) => bookmarkRecord(b, participant));
    countNote(s, 'data.inv.bookmarks.note.count', 'data.inv.bookmarks.note.empty');
    const list = s.tail.find((r) => fieldOf(r, 'data.inv.field.your-list-of-bookmarked-posts')?.present === true);
    if (list && participant) {
      const own = new Set(marks.filter((b) => b.scope !== 'global').map((b) => String(b.postId))).size;
      list.fields = (list.fields as Field[]).map((f) => (copyKey(f.label) === 'data.inv.field.your-list-of-bookmarked-posts' ? { ...f, value: String(own) } : f));
    }
  };

  const patchTrust = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'trust');
    if (!s) return;
    const recorded = (() => {
      let found: unknown = null;
      for (const x of ctx.recording.exchanges) if (x.session === session && x.method === 'GET' && bare(x.path) === `${group}/trust`) found = x.response;
      return isObject(found) && Array.isArray(found.mine) ? found.mine.filter(isObject) : [];
    })();
    const read = readNow(session, `${group}/trust`);
    const now = isObject(read) && Array.isArray(read.mine) ? read.mine.filter(isObject) : [];
    const handles = new Set(now.map((t) => String(t.handle)));
    const was = new Set(recorded.map((t) => String(t.handle)));
    const records = [...s.lead, ...s.items];
    const kept = records.filter((r) => !(isObject(r.action) && r.action.kind === 'withdraw_trust' && !handles.has(String(r.action.handle))));
    const fresh = now.filter((t) => !was.has(String(t.handle))).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(nominationRecord);
    if (fresh.length === 0 && kept.length === records.length) return;
    s.lead = [];
    s.items = [...fresh, ...kept];
  };

  const patchBlocklist = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'blocklist');
    if (!s || session !== 'organizer' || !ctx.writes(session).some((w) => /\/email-blocklist(\/|$)/.test(bare(w.path)))) return;
    const read = readNow(session, `${group}/email-blocklist`);
    s.items = (isObject(read) && Array.isArray(read.entries) ? read.entries.filter(isObject) : []).map(blockedRecord);
    countNote(s, 'data.inv.blocklist.countNote', null);
  };

  const putRows = (record: DataRecord, label: string, fields: Field[], after?: string) => {
    const rows = record.fields as Field[];
    const first = rows.findIndex((f) => copyKey(f.label) === label);
    const kept = rows.filter((f) => copyKey(f.label) !== label);
    let at = first;
    if (at === -1 && after) at = kept.findIndex((f) => copyKey(f.label) === after) + 1;
    if (at <= 0 && first === -1 && !after) at = kept.length;
    kept.splice(Math.max(0, Math.min(at, kept.length)), 0, ...fields);
    record.fields = kept;
  };
  const refresh = (record: DataRecord, label: string, build: (state: 'now' | 'then') => Field | Field[] | null, after?: string) => {
    const now = build('now');
    const then = build('then');
    if (now === null || JSON.stringify(now) === JSON.stringify(then)) return;
    putRows(record, label, (Array.isArray(now) ? now : [now]).map((f) => finished({ fields: [f] }).fields as Field[]).flat(), after);
  };
  const READ_NOTE = 'data.inv.fieldNote.kept-so-the-new-message-badges-do-not-return';
  const REFS_NOTE = 'data.inv.fieldNote.kept-so-the-references-note-stays-dismissed';
  const MARKERS: Record<string, string> = {
    feed: 'data.inv.field.last-read-the-general-feed', room: 'data.inv.field.last-read-the-organizers-room', support: 'data.inv.field.last-read-the-support-chat',
    team: 'data.inv.field.last-read-the-conversation-with-the-team', verified: 'data.inv.field.last-read-the-verified-chat',
  };
  const REFS: Record<string, string> = {
    feed: 'data.inv.field.references-note-cleared-in-the-feed', room: 'data.inv.field.references-note-cleared-in-the-room', verified: 'data.inv.field.references-note-cleared-in-the-verified-chat',
  };
  const thenRead = (session: DemoSession, path: string): unknown => {
    let found: unknown = null;
    for (const x of ctx.recording.exchanges) if (x.session === session && x.method === 'GET' && x.status < 300 && bare(x.path) === path && !/[?&](before|after)/i.test(x.path)) found = x.response;
    return found;
  };

  const patchOwnRecord = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'participants');
    if (!s) return;
    const organizer = session === 'organizer';
    const record = organizer
      ? s.items.find((r) => titleKey(r) === 'data.inv.participants.recordTitle.you')
      : s.lead.find((r) => (titleKey(r) ?? '').startsWith('data.inv.participants.selfTitle'));
    if (!record) return;
    const me = { now: readNow(session, '/participants/me'), then: ctx.recordedSelf(session) as unknown };
    const at = (state: 'now' | 'then') => (isObject(me[state]) ? (me[state] as Json) : {});
    refresh(record, 'data.inv.field.avatar', (st) => (at(st).avatar === at('then').avatar && st === 'now' ? null : { ...(fieldOf(record, 'data.inv.field.avatar') ?? {}), value: at(st).avatar }));
    refresh(record, 'data.inv.field.avatar-emblem', (st) => {
      const emblem = at(st).emblem;
      if (organizer) return typeof emblem === 'string' && emblem ? enc(visible('data.inv.field.avatar-emblem', emblem), 1) : notStored('data.inv.field.avatar-emblem', 'data.inv.fieldNote.you-have-not-chosen-an-emblem-yet');
      return typeof emblem === 'string' && emblem
        ? enc(visible('data.inv.field.avatar-emblem', emblem, 'data.inv.fieldNote.the-mark-on-your-badge-that-shows-other'), 1)
        : notStored('data.inv.field.avatar-emblem', 'data.inv.fieldNote.emblems-mark-the-badge-of-whoever-runs-the');
    });
    const organizerPref = organizer ? thenRead(session, `${group}/organizer-notify-preference`) : null;
    const notify = organizerPref !== null
      ? { now: readNow(session, `${group}/organizer-notify-preference`), then: organizerPref }
      : { now: me.now, then: me.then };
    const pref = (st: 'now' | 'then') => (isObject(notify[st]) ? (notify[st] as Json) : {});
    refresh(record, 'data.inv.field.notification-email', (st) => (pref(st).notifyEmail === true
      ? enc(hiddenFromYou('data.inv.field.notification-email', 'data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable'), 2)
      : notStored('data.inv.field.notification-email', 'data.inv.fieldNote.you-have-not-given-a-notification-email-so')));
    refresh(record, 'data.inv.field.notification-email-used-for-updates', (st) => {
      const p = pref(st);
      const digests = p.notifyEmailDigests !== false;
      return p.notifyEmail === true
        ? digests
          ? visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.yes', 'data.inv.fieldNote.updates-are-sent-to-the-notification-email')
          : visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.no', 'data.inv.fieldNote.your-notification-email-is-kept-only-so-you')
        : visible('data.inv.field.notification-email-used-for-updates', digests ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no', 'data.inv.fieldNote.nothing-is-sent-because-no-notification-email');
    });
    refresh(record, 'data.inv.field.notification-phone', (st) => (pref(st).notifyPhone === true
      ? enc(hiddenFromYou('data.inv.field.notification-phone', 'data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable'), 2)
      : notStored('data.inv.field.notification-phone', 'data.inv.fieldNote.you-have-not-given-a-notification-number-so')));
    refresh(record, 'data.inv.field.notification-language', (st) => {
      const lang = pref(st).notifyLang;
      return typeof lang === 'string' && lang
        ? visible('data.inv.field.notification-language', lang === 'es' ? 'data.inv.fieldValue.spanish' : 'data.inv.fieldValue.english', 'data.inv.fieldNote.the-language-your-notifications-are-written')
        : notStored('data.inv.field.notification-language', 'data.inv.fieldNote.you-have-not-chosen-a-notification-language');
    });
    const display = { now: readNow(session, `${group}/display-settings`), then: thenRead(session, `${group}/display-settings`) };
    const settings = (st: 'now' | 'then') => (isObject(display[st]) && isObject((display[st] as Json).settings) ? ((display[st] as Json).settings as Json) : null);
    const displayRows = (st: 'now' | 'then') => ownDisplayFields(settings(st));
    if (JSON.stringify(displayRows('now')) !== JSON.stringify(displayRows('then'))) {
      for (const f of displayRows('now')) putRows(record, String(f.label), [f]);
    }
    const copies = { now: readNow(session, `${group}/me/username-sealed`), then: thenRead(session, `${group}/me/username-sealed`) };
    refresh(record, SEALED_NAME_LABEL, (st) => {
      const c = isObject(copies[st]) ? (copies[st] as Json) : null;
      if (!c || st === 'then' || at('now').nameHash === at('then').nameHash) return st === 'now' ? null : null;
      const field = { ...enc(hiddenFromYou(SEALED_NAME_LABEL, 'data.inv.fieldNote.your-display-name-sealed-on-your-phone-with-the'), 1), ...(organizer ? {} : { deletedOnLeave: true }) };
      return typeof c.sealed === 'string' && c.sealed
        ? openable(field, { form: 'name', handle: String(ctx.recordedSelf(session).handle), sealed: c.sealed, hash: c.hash })
        : notStored(SEALED_NAME_LABEL, 'data.inv.fieldNote.sealed-on-your-phone-once-your-app-holds-the');
    });
    const areasRead = readNow(session, `${group}/areas`);
    const areas = isObject(areasRead) && Array.isArray(areasRead.areas) ? areasRead.areas.filter(isObject) : [];
    const organizing = ctx.writes(session).filter((w) => w.method === 'PUT' && (bare(w.path) === `${group}/ladder` || bare(w.path) === `${group}/areas/mine`));
    if (organizing.length > 0) {
      const meta = organizingMetaOf(record, areas);
      for (const w of organizing) {
        const asOf = cutoff(w.at);
        if (bare(w.path).endsWith('/ladder') && typeof w.body.level === 'number') {
          const level = meta.level ?? 0;
          const shown = !meta.levelChangedAt || Date.parse(meta.levelChangedAt) <= asOf || level <= (meta.previousLevel ?? 0) ? level : (meta.previousLevel ?? 0);
          Object.assign(meta, { previousLevel: shown, level: w.body.level, levelChangedAt: w.at });
        } else if (bare(w.path).endsWith('/areas/mine')) {
          const shown = !meta.areaChangedAt || Date.parse(meta.areaChangedAt) <= asOf ? (meta.area ?? null) : (meta.previousArea ?? null);
          Object.assign(meta, { previousArea: shown, area: typeof w.body.areaId === 'string' ? w.body.areaId : null, areaChangedAt: w.at });
        }
      }
      for (const f of ownOrganizingFields(meta, areas).slice(0, 6)) putRows(record, String(f.label), [finished({ fields: [f] }).fields as Field].flat());
    }
    refresh(record, 'data.inv.field.identity-notice-dismissed', (st) => {
      const v = at(st).identityNoticeDismissedAt;
      return dateField('data.inv.field.identity-notice-dismissed', typeof v === 'string' ? v : null, 'data.inv.fieldNote.kept-so-the-safety-note-stays-dismissed-when');
    });
    const latest = new Map<string, string>();
    for (const w of ctx.writes(session)) {
      if (bare(w.path) === `${group}/read-markers`) {
        for (const [k, v] of Object.entries(w.body)) if (MARKERS[k] && typeof v === 'string') latest.set(MARKERS[k]!, v);
      } else if (bare(w.path) === `${group}/references/dismiss` && typeof w.body.channel === 'string' && REFS[w.body.channel]) {
        latest.set(REFS[w.body.channel]!, w.at);
      }
    }
    for (const [label, when] of latest) {
      const was = fieldOf(record, label);
      if (was?.present && typeof was.value === 'string' && Date.parse(was.value) >= Date.parse(when)) continue;
      putRows(record, label, [enc(dateField(label, when, Object.values(REFS).includes(label) ? REFS_NOTE : READ_NOTE), 1)]);
    }
    if (organizer && ctx.opened.size > 0) {
      const note = 'data.inv.fieldNote.one-date-for-each-members-conversation-the-last-time';
      const count = fieldOf(record, 'data.inv.field.opened-members-conversations-with-the-team');
      const last = fieldOf(record, 'data.inv.field.last-opened-a-members-conversation-with-the-team');
      const before = count?.present ? Number(count.value) : 0;
      putRows(record, 'data.inv.field.opened-members-conversations-with-the-team', [visible('data.inv.field.opened-members-conversations-with-the-team', String(Math.max(before, ctx.opened.size)), note)]);
      const newest = [...ctx.opened.values(), ...(last?.present && typeof last.value === 'string' ? [last.value] : [])].sort().at(-1)!;
      putRows(record, 'data.inv.field.last-opened-a-members-conversation-with-the-team', [dateField('data.inv.field.last-opened-a-members-conversation-with-the-team', newest, note)]);
    }
  };

  const patchRoster = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'participants');
    if (!s || session !== 'organizer') return;
    const marked = new Map<string, string | null>();
    for (const w of ctx.writes(session)) {
      const m = w.method === 'POST' ? /^\/initiatives\/[^/]+\/members\/([^/]+)\/verified$/.exec(bare(w.path)) : null;
      if (m) marked.set(decodeURIComponent(m[1]!), w.body.verified === true ? w.at : null);
    }
    const touched = ctx.writes(session).some((w) => /\/(co-organizers(\/revoke)?|chat\/(mute|unmute))$/.test(bare(w.path)));
    if (!touched && marked.size === 0) return;
    const now = readNow(session, `${group}/participants`);
    const then = thenRead(session, `${group}/participants`);
    const byHandle = (read: unknown) => new Map((isObject(read) && Array.isArray(read.participants) ? read.participants.filter(isObject) : []).map((p) => [String(p.handle), p]));
    const rosterNow = byHandle(now);
    const rosterThen = byHandle(then);
    const role = (p: Json | undefined) => (p?.coOrganizerState === 'accepted' ? 'data.inv.fieldValue.co-organizer' : p?.coOrganizerState === 'pending' ? 'data.inv.fieldValue.member-invited-to-co-organize' : 'data.inv.fieldValue.member');
    for (const record of s.items) {
      const handle = String(fieldOf(record, 'data.inv.field.member-id')?.value ?? '');
      if (!handle || titleKey(record) === 'data.inv.participants.recordTitle.you') continue;
      const p = rosterNow.get(handle);
      const was = rosterThen.get(handle);
      if (p && was && role(p) !== role(was)) putRows(record, 'data.inv.field.role', [visible('data.inv.field.role', role(p))]);
      if (p && was && p.canPost !== was.canPost) putRows(record, 'data.inv.field.can-post-in-chat', [visible('data.inv.field.can-post-in-chat', p.canPost === false ? 'No' : 'Yes')]);
      if (marked.has(handle)) {
        putRows(record, 'data.inv.field.identity-verified-in-person', [enc(dateField('data.inv.field.identity-verified-in-person', marked.get(handle) ?? null, 'data.inv.fieldNote.marked-by-the-organizing-team-after-a-private'), 1)]);
      }
    }
  };

  const patchInitiative = (session: DemoSession, sections: Section[]) => {
    const record = section(sections, 'initiative')?.items[0] ?? section(sections, 'initiative')?.lead[0];
    if (!record) return;
    const read = { now: readNow(session, group), then: thenRead(session, group) };
    const sum = (st: 'now' | 'then') => (isObject(read[st]) ? (read[st] as Json) : {});
    refresh(record, 'data.inv.field.description', (st) => {
      const s = sum(st);
      if (s.description == null) return notStored('data.inv.field.description', 'data.inv.fieldNote.not-set-the-organizer-has-not-written-a');
      return s.descriptionSealed
        ? openable(enc(hiddenFromYou('data.inv.field.description', sealedNote('all')), 1), { form: 'text', sealed: s.description, purpose: 'initiative-description', channel: 'all' })
        : enc(visible('data.inv.field.description', s.description), 1);
    });
    refresh(record, 'data.inv.field.status', (st) => visible('data.inv.field.status', sum(st).status));
    refresh(record, 'data.inv.field.estimated-unit-size', (st) => (sum(st).estimatedUnitSize != null
      ? enc(visible('data.inv.field.estimated-unit-size', String(sum(st).estimatedUnitSize)), 1)
      : notStored('data.inv.field.estimated-unit-size', 'data.inv.fieldNote.not-set-the-organizer-has-not-estimated-the')));
    refresh(record, 'data.inv.field.industry', (st) => (sum(st).industry != null
      ? enc(visible('data.inv.field.industry', sum(st).industry), 1)
      : notStored('data.inv.field.industry', 'data.inv.fieldNote.not-set-the-organizer-has-not-chosen-a')));
    refresh(record, 'data.inv.field.majority-test', (st) => majorityTestField(isObject(sum(st).majorityTest) ? (sum(st).majorityTest as Json) : null));
    refresh(record, 'data.inv.field.strike-date', (st) => dateField('data.inv.field.strike-date', typeof sum(st).strikeDate === 'string' ? (sum(st).strikeDate as string) : null));
    refresh(record, 'data.inv.field.strike-end', (st) => encIfPresent(dateField('data.inv.field.strike-end', typeof sum(st).strikeEnd === 'string' ? (sum(st).strikeEnd as string) : null), 1));
    refresh(record, 'data.inv.field.strike-details', (st) => detailsField('data.inv.field.strike-details', sum(st).strikeDetails, sum(st).strikeDetailsSealed === true, 'strike-details', sum(st).strikeDate));
    refresh(record, 'data.inv.field.meeting-date', (st) => dateField('data.inv.field.meeting-date', typeof sum(st).meetingDate === 'string' ? (sum(st).meetingDate as string) : null));
    refresh(record, 'data.inv.field.meeting-end', (st) => encIfPresent(dateField('data.inv.field.meeting-end', typeof sum(st).meetingEnd === 'string' ? (sum(st).meetingEnd as string) : null), 1));
    refresh(record, 'data.inv.field.meeting-details', (st) => detailsField('data.inv.field.meeting-details', sum(st).meetingDetails, sum(st).meetingDetailsSealed === true, 'meeting-details', sum(st).meetingDate));
    refresh(record, 'data.inv.field.check-in-enabled', (st) => visible('data.inv.field.check-in-enabled', yesNo(sum(st).checkinEnabled === true)));
    const areas = { now: readNow(session, `${group}/areas`), then: thenRead(session, `${group}/areas`) };
    const area = (st: 'now' | 'then') => (isObject(areas[st]) ? (areas[st] as Json) : {});
    refresh(record, 'data.inv.field.areas', (st) => areasField(Array.isArray(area(st).areas) ? (area(st).areas as unknown[]).filter(isObject) : []));
    if (lastWrite(session, (w) => w.method === 'PUT' && bare(w.path) === `${group}/areas`)) {
      putRows(record, 'data.inv.field.coverage-building', [(finished({ fields: [coverageField(area('now').building)] }).fields as Field[])[0]!]);
    }
    const shifts = { now: readNow(session, `${group}/strike/shifts`), then: thenRead(session, `${group}/strike/shifts`) };
    refresh(record, 'data.inv.field.strike-shifts', (st) => {
      const list = isObject(shifts[st]) && Array.isArray((shifts[st] as Json).shifts) ? ((shifts[st] as Json).shifts as unknown[]).filter(isObject) : [];
      return list.map((sh) => shiftField('data.inv.field.strike-shifts', sh));
    }, 'data.inv.field.strike-last-changed');
    const part = { now: readNow(session, `${group}/participation`), then: thenRead(session, `${group}/participation`) };
    const entries = (st: 'now' | 'then') => (isObject(part[st]) && Array.isArray((part[st] as Json).entries) ? ((part[st] as Json).entries as unknown[]).length : 0);
    const more = entries('now') - entries('then');
    if (more !== 0) {
      const was = fieldOf(record, 'data.inv.field.participation-history');
      const count = (isObject(was?.value) && isObject(was.value.params) ? Number(was.value.params.count) : 0) + more;
      putRows(record, 'data.inv.field.participation-history', [count > 0
        ? enc(visible('data.inv.field.participation-history', { key: 'data.inv.fieldValue.participation-entries', params: { count } }, 'data.inv.fieldNote.participation-history'), 1)
        : notStored('data.inv.field.participation-history', 'data.inv.fieldNote.nothing-has-ended-yet')]);
    }
    const week = (st: 'now' | 'then') => (isObject(part[st]) && typeof (part[st] as Json).conversationsThisWeek === 'number' ? ((part[st] as Json).conversationsThisWeek as number) : 0);
    const held = week('now') - week('then');
    const weekly = fieldOf(record, 'data.inv.field.organizing-conversations-each-week');
    if (held !== 0 && weekly?.present && typeof weekly.value === 'string') {
      const value = weekly.value.replace(/^(\d{4}-\d{2}-\d{2}): (\d+)/, (_m, d: string, n: string) => `${d}: ${Math.max(0, Number(n) + held)}`);
      putRows(record, 'data.inv.field.organizing-conversations-each-week', [{ ...weekly, value }]);
    }
    if (session === 'organizer') {
      const upkeep = /\/(read-markers|references\/dismiss|identity-notice\/dismiss|post-deletions\/.*|display-settings|history\/done|co-organizers\/ack|me\/username-sealed)$/;
      const act = lastWrite(session, (w) => !upkeep.test(bare(w.path)));
      if (act) putRows(record, 'data.inv.field.last-organizer-activity', [dateField('data.inv.field.last-organizer-activity', act.at)]);
    }
    const codeChanged = sum('now').inviteCodeChanged === true;
    const qr = codeChanged ? readNow(session, `${group}/join-qr`) : null;
    const ending = isObject(qr) && typeof qr.inviteEnding === 'string' ? qr.inviteEnding : null;
    putRows(record, 'data.inv.field.second-part-of-the-invite-code', [(finished({ fields: [inviteEndingField(codeChanged, ending)] }).fields as Field[])[0]!], 'data.inv.field.invite-code');
    const hadVerified = !!fieldOf(record, 'data.inv.field.work-accounts-and-emails-that-verified-a') && sum('then').codeIsEnough !== true;
    const joiningNow = joiningFields(sum('now'), hadVerified);
    if (JSON.stringify(joiningNow) !== JSON.stringify(joiningFields(sum('then'), hadVerified))) {
      const labels = ['data.inv.field.let-people-join-with-the-code-alone', 'data.inv.field.pause-joining-with-the-code-alone', 'data.inv.field.only-verified-members-can-post', 'data.inv.field.work-accounts-and-emails-that-verified-a'];
      record.fields = (record.fields as Field[]).filter((f) => !labels.includes(String(copyKey(f.label))));
      const at = (record.fields as Field[]).findIndex((f) => copyKey(f.label) === 'data.inv.field.last-organizer-activity');
      (record.fields as Field[]).splice(at + 1, 0, ...joiningNow.map((f) => (finished({ fields: [f] }).fields as Field[])[0]!));
    }
  };

  const patchVerifiedEvents = (session: DemoSession, sections: Section[]) => {
    const s = section(sections, 'verified');
    if (!s || withheldForm(s) || !ctx.writes(session).some((w) => /\/verified\/(meeting|strike|test)\//.test(bare(w.path)))) return;
    const events = readNow(session, `${group}/verified/events`);
    const shiftsRead = readNow(session, `${group}/strike/shifts?scope=verified`);
    const shifts = isObject(shiftsRead) && Array.isArray(shiftsRead.shifts) ? shiftsRead.shifts.filter(isObject) : [];
    const records: DataRecord[] = [];
    const TITLES = { meeting: 'data.inv.verified.meetingTitle', strike: 'data.inv.verified.strikeTitle', test: 'data.inv.verified.testTitle' } as const;
    for (const kind of ['meeting', 'strike', 'test'] as const) {
      const event = isObject(events) && isObject(events[kind]) ? (events[kind] as Json) : null;
      if (!event) continue;
      const kept = s.lead.find((r) => titleKey(r) === TITLES[kind]);
      const mine = isObject(event.mine) ? event.mine : {};
      const answer = (field: 'committed' | 'tookPart', label: string): string | null => {
        const write = lastWrite(session, (w) => bare(w.path) === `${group}/verified/${kind}/answer` && typeof w.body[field] === 'boolean');
        if (write) return write.body[field] === true ? countsFrom(write.at) : null;
        const f = kept ? fieldOf(kept, label) : undefined;
        return f?.present && typeof f.value === 'string' ? f.value : null;
      };
      const fromLabel = kind === 'test' ? 'data.inv.field.counted-from-you-are-in' : kind === 'strike' ? 'data.inv.field.when-you-committed-to-the-strike' : 'data.inv.field.when-you-rsvpd';
      const committedFrom = mine.committed === true ? answer('committed', fromLabel) : null;
      const tookPartFrom = mine.tookPart === true ? answer('tookPart', 'data.inv.field.counted-from-you-did-it') : null;
      const notYet = (from: string | null) => (from && Date.parse(from) > cutoff(ctx.now()) ? 1 : 0);
      const totals = {
        committed: Math.max(0, Number(event.committedCount ?? 0) - notYet(committedFrom)),
        tookPart: Math.max(0, Number(event.tookPartCount ?? 0) - notYet(tookPartFrom)),
      };
      const checkedIn = kept ? fieldOf(kept, 'data.inv.field.checked-in') : undefined;
      records.push(verifiedEventRecord(kind, event, { committed: mine.committed === true, committedFrom, tookPart: mine.tookPart === true, tookPartFrom, ...(checkedIn ? { checkedIn } : {}) }, totals, kind === 'strike' ? shifts : []));
    }
    s.lead = records;
  };

  const patchShifts = (session: DemoSession, sections: Section[]) => {
    const record = section(sections, 'commitments')?.lead[0] ?? section(sections, 'commitments')?.items[0];
    if (!record || !ctx.writes(session).some((w) => /\/strike\/shifts|\/strike\/(cancel|complete)$|\/verified\/strike\/(cancel|complete)$/.test(bare(w.path)))) return;
    const recordedRows = (record.fields as Field[]);
    const signedAt = new Map<string, string>();
    for (let i = 0; i < recordedRows.length; i += 1) {
      const f = recordedRows[i]!;
      const next = recordedRows[i + 1];
      if (copyKey(f.label) === 'data.inv.field.your-strike-shifts' && isObject(f.value) && isObject(f.value.params) && next && typeof next.value === 'string') {
        signedAt.set(`${iso(f.value.params.start)} ${iso(f.value.params.end)}`, next.value);
      }
    }
    const rows: Array<{ at: string; fields: Field[] }> = [];
    for (const [scope, path] of [['group', `${group}/strike/shifts`], ['verified', `${group}/strike/shifts?scope=verified`]] as const) {
      const read = readNow(session, path);
      for (const sh of isObject(read) && Array.isArray(read.shifts) ? read.shifts.filter(isObject) : []) {
        if (sh.mine !== true) continue;
        const key = `${iso(sh.startsAt)} ${iso(sh.endsAt)}`;
        const write = lastWrite(session, (w) => bare(w.path) === `/strike/shifts/${String(sh.id)}/signup`);
        const when = write?.at ?? signedAt.get(key) ?? ctx.now();
        const channel = scope === 'verified' ? 'verified' : 'all';
        rows.push({ at: when, fields: [
          { ...shiftField('data.inv.field.your-strike-shifts', sh, channel, readsChannel(sections, channel === 'verified' ? 'verified' : 'all')), deletedOnLeave: true },
          { ...dateField('data.inv.field.when-you-signed-up-for-a-shift', when), deletedOnLeave: true },
        ] });
      }
    }
    rows.sort((a, b) => a.at.localeCompare(b.at));
    record.fields = recordedRows.filter((f) => !['data.inv.field.your-strike-shifts', 'data.inv.field.when-you-signed-up-for-a-shift'].includes(String(copyKey(f.label))));
    const at = (record.fields as Field[]).findIndex((f) => copyKey(f.label) === 'data.inv.field.who-signed-up-for-which-shift');
    (record.fields as Field[]).splice(at === -1 ? (record.fields as Field[]).length : at, 0, ...rows.flatMap((r) => r.fields.map((f) => (finished({ fields: [f] }).fields as Field[])[0]!)));
  };

  const current = (session: DemoSession): Section[] | null => {
    const key = `${ctx.writes(session).length} ${Math.floor(Date.now() / FIVE_MINUTES)} ${[...ctx.opened.values()].join(',')}`;
    const hit = built.get(session);
    if (hit?.key === key) return hit.sections;
    const sections = build(session);
    built.set(session, { key, sections });
    return sections;
  };
  const build = (session: DemoSession): Section[] | null => {
    const recorded = recordedSections(session);
    if (!recorded) return null;
    const sections = structuredClone(recorded);
    const posts = postsNow(session);
    patchPosts(session, sections, posts);
    patchVotes(session, sections, posts);
    patchAgreements(session, sections, posts);
    patchCommitments(session, sections);
    patchTeamThread(session, sections);
    patchSupport(session, sections);
    patchReports(session, sections);
    patchDocuments(session, sections);
    patchBookmarks(session, sections);
    patchTrust(session, sections);
    patchBlocklist(session, sections);
    patchOwnRecord(session, sections);
    patchRoster(session, sections);
    patchInitiative(session, sections);
    patchVerifiedEvents(session, sections);
    patchShifts(session, sections);
    return sections;
  };

  const firstPage = (s: Section): Json => {
    const paged = isObject(s.category.pagination);
    const hasMore = s.items.length > DATA_PAGE_SIZE;
    return {
      ...s.category,
      records: [...s.lead, ...(paged ? s.items.slice(0, DATA_PAGE_SIZE) : s.items), ...s.tail],
      ...(paged ? { pagination: { hasMore, cursor: hasMore ? `o:${DATA_PAGE_SIZE}` : null } } : {}),
    };
  };
  const offsetOf = (cursor: string | null): number => {
    const m = cursor ? /^o:(\d+)$/.exec(cursor) : null;
    return m ? Number(m[1]) : 0;
  };

  const inventory: DemoAction = (request, session) => {
    if (request.method !== 'GET' || !INVENTORY.test(bare(request.path)) || session === 'anonymous') return null;
    const sections = current(session);
    const recorded = ctx.lastAnswer(session, (p) => INVENTORY.test(p));
    if (!sections || !isObject(recorded)) return null;
    return ok(structuredClone({ ...recorded, categories: sections.map(firstPage) }));
  };

  const categoryPage: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? CATEGORY_PAGE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const s = current(session)?.find((x) => x.category.key === m[1]);
    if (!s || !isObject(s.category.pagination)) return null;
    const from = offsetOf(queryOf(request.path).get('cursor'));
    const records = s.items.slice(from, from + DATA_PAGE_SIZE);
    const hasMore = s.items.length > from + DATA_PAGE_SIZE;
    return ok(structuredClone({ records, pagination: { hasMore, cursor: hasMore ? `o:${from + DATA_PAGE_SIZE}` : null } }));
  };

  const keyView: DemoAction = (request, session) => {
    const m = request.method === 'GET' ? KEY_VIEW.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const sections = current(session);
    if (!sections) return null;
    const key = m[1] === 'e2ee' ? 'e2ee' : Number(m[1]);
    const matches = (f: Field) => (key === 'e2ee' ? f.sealed === true : f.encKey === key || f.fingerprintKey === key);
    const rows: Json[] = [];
    for (const s of sections) {
      const paged = isObject(s.category.pagination);
      const pages = paged ? [[...s.lead, ...s.items.slice(0, DATA_PAGE_SIZE), ...s.tail]] : [[...s.lead, ...s.items, ...s.tail]];
      for (let from = DATA_PAGE_SIZE; paged && from < s.items.length; from += DATA_PAGE_SIZE) pages.push(s.items.slice(from, from + DATA_PAGE_SIZE));
      for (const page of pages) {
        for (const record of page) {
          for (const field of record.fields as Field[]) if (matches(field)) rows.push({ categoryKey: s.category.key, categoryTitle: s.category.title, field });
        }
      }
    }
    const q = queryOf(request.path);
    const limit = Math.max(1, Math.min(200, Number(q.get('limit')) || DATA_PAGE_SIZE));
    const cursor = q.get('cursor');
    const from = cursor && /^kv:(\d+)$/.test(cursor) ? Number(cursor.slice(3)) : 0;
    const page = rows.slice(from, from + limit);
    const hasMore = rows.length > from + limit;
    return ok(structuredClone({ rows: page, hasMore, cursor: hasMore ? `kv:${from + limit}` : null, total: rows.length }));
  };

  return { actions: [inventory, categoryPage, keyView] };
}
