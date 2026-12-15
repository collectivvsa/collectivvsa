// In the demo's Data tab, a post as a record, a vote and an agreement, each written from the post as the
// feed reads it, the way the server writes them from the stored post.
import { isObject, type Json } from './kit';
import { postBinding, postWords } from '../../crypto/postBinding';
import { dateField, enc, encIfPresent, fieldOf, finished, hiddenFromYou, notStored, openable, valueField, visible, type DataRecord, type Field } from './dataFields';

const GROUP_KEY_NOTE = 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key';

export function sealedNote(audience: unknown): string {
  return audience === 'leads'
    ? 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-rooms-key'
    : audience === 'verified'
      ? 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-verified-chats-key'
      : GROUP_KEY_NOTE;
}
export const channelOf = (audience: unknown): 'all' | 'leads' | 'verified' => (audience === 'leads' ? 'leads' : audience === 'verified' ? 'verified' : 'all');

const asPost = (p: Json) => p as unknown as Parameters<typeof postWords>[0];

function postOpening(p: Json, question: boolean, sealed: unknown, parentOfQuestion: boolean): Json | null {
  if (typeof sealed !== 'string' || !sealed) return null;
  if (p.authorType !== 'organizer' && (!p.authorHandle || !p.authorKey)) return null;
  const words = question
    ? { purpose: 'poll-question', binding: { ...postBinding(asPost(p)), ...(parentOfQuestion ? {} : { parent: null }) } }
    : postWords(asPost(p));
  return { form: 'text', sealed, purpose: words.purpose, channel: channelOf(p.audience), binding: words.binding, frankingTag: typeof p.frankingTag === 'string' ? p.frankingTag : '' };
}

export function storedOpening(p: Json, question: boolean, readsChannel: boolean): Json | null {
  return readsChannel ? postOpening(p, question, question ? p.question : p.content, false) : null;
}

const textOf = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const KINDS = 'data.inv.titles.kind.';
function kindOf(p: Json): string {
  if (p.strikeEvent) return `${KINDS}strikeAnnouncement`;
  if (p.meetingEvent) return `${KINDS}meetingAnnouncement`;
  if (p.testEvent) return `${KINDS}structureTestRecord`;
  if (p.type === 'poll') return `${KINDS}poll`;
  if (p.automated) return `${KINDS}automaticAnnouncement`;
  if (p.notify) return `${KINDS}announcement`;
  return `${KINDS}message`;
}

function pollAnswersValue(answers: unknown, maxChoices: unknown): unknown {
  if (answers === 'several') return { key: 'data.inv.fieldValue.poll-answers-several', params: { max: typeof maxChoices === 'number' ? maxChoices : 0 } };
  return answers === 'score' ? 'data.inv.fieldValue.poll-answers-score' : 'data.inv.fieldValue.poll-answers-one';
}

export interface Reader {
  participant: boolean;
  handle: string;
}

export function postRecord(p: Json, reader: Reader, recorded?: DataRecord): DataRecord {
  const organizer = p.authorType === 'organizer';
  const readable = textOf(p.authorUsername);
  const organizerName = organizer ? readable : null;
  const member = `@${readable ?? textOf(p.authorHandle) ?? '?'}`;
  const author = organizer ? (organizerName ? `${organizerName} (organizer)` : 'Organizer') : member;
  const name = !organizer && readable === null && isObject(p.authorName) && typeof p.authorName.sealed === 'string' && typeof p.authorName.hash === 'string'
    ? { form: 'name', handle: p.authorName.handle ?? p.authorHandle, sealed: p.authorName.sealed, hash: p.authorName.hash }
    : null;
  const audience = p.audience;
  const fields: Field[] = [name ? openable(enc(visible('data.inv.field.author', author), 1), name) : enc(visible('data.inv.field.author', author), 1)];
  if (!organizer) {
    fields.push(p.authorHandle
      ? visible('data.inv.field.author-id', p.authorHandle, 'data.inv.fieldNote.the-short-public-tag-that-links-this-post-to')
      : notStored('data.inv.field.author-id', 'data.inv.fieldNote.the-author-has-left-so-this-post-is-no-longer'));
  }
  if (p.type === 'poll') {
    const options = Array.isArray(p.options) ? p.options : [];
    if (p.textSealed) {
      const question = enc(hiddenFromYou('data.inv.field.question', GROUP_KEY_NOTE), 1);
      const optionsField = enc(hiddenFromYou('data.inv.field.options', GROUP_KEY_NOTE), 1);
      const asked = postOpening(p, true, p.question, true);
      fields.push(asked ? openable(question, asked) : question);
      fields.push(asked && options.length > 0
        ? openable(optionsField, {
            form: 'list',
            items: options.map((o, i) => ({ form: 'text', sealed: o, purpose: 'poll-option', channel: channelOf(audience), binding: { author: (asked.binding as Json).author, parent: null, place: String(i) }, parentFrom: asked })),
          })
        : optionsField);
    } else {
      fields.push(encIfPresent(valueField('data.inv.field.question', typeof p.question === 'string' ? p.question : null), 1));
      fields.push(enc(visible('data.inv.field.options', options.join(', ')), 1));
    }
    fields.push(encIfPresent(dateField('data.inv.field.poll-closes', typeof p.closesAt === 'string' ? p.closesAt : null), 1));
    fields.push(enc(visible('data.inv.field.poll-answers', pollAnswersValue(p.pollAnswers ?? 'one', p.maxChoices)), 1));
    if (typeof p.closesAt === 'string' && Date.parse(p.closesAt) <= Date.now() && Array.isArray(p.tally)) fields.push(...frozenFields(p));
  } else if (p.textSealed) {
    const message = enc(hiddenFromYou('data.inv.field.message', sealedNote(audience)), 1);
    const opening = postOpening(p, false, p.content, true);
    fields.push(opening ? openable(message, opening) : message);
  } else if (isObject(p.documentRef) && p.documentRef.titleSealed) {
    const message = enc(hiddenFromYou('data.inv.field.message', sealedNote(audience)), 1);
    const title = String(p.documentRef.title);
    fields.push(typeof p.content === 'string' && p.content.includes(title)
      ? openable(message, {
          form: 'within', text: p.content,
          part: { form: 'text', sealed: title, purpose: 'document-title', channel: audience === 'verified' ? 'verified' : 'all', binding: { author: '', parent: null, place: '' } },
        })
      : message);
  } else {
    fields.push(encIfPresent(valueField('data.inv.field.message', typeof p.content === 'string' ? p.content : null), 1));
  }
  if (typeof p.frankingTag === 'string') fields.push(enc(hiddenFromYou('data.inv.field.check-for-reports', 'data.inv.fieldNote.made-on-the-writers-device-from-the-message'), 1));
  if (typeof p.authorKey === 'string' && p.authorKey) {
    fields.push(enc(visible('data.inv.field.the-key-it-was-written-with', p.authorKey, 'data.inv.fieldNote.worked-out-by-the-writers-app-from-their-own'), 1));
  }
  if (isObject(p.replyTo)) fields.push(visible('data.inv.field.in-reply-to', 'data.inv.fieldValue.another-post-in-this-feed'));
  const mentioned = mentionedNames(p);
  if (mentioned.length > 0) {
    fields.push(enc(visible('data.inv.field.names-mentioned', mentioned.map((n) => `@${n}`).join(', '), 'data.inv.fieldNote.one-plaintext-link-per-member-this-message'), 1));
  }
  if (p.automated) fields.push(enc(visible('data.inv.field.automatic-announcement', 'data.inv.fieldValue.yes'), 1));
  if (p.notify) fields.push(enc(visible('data.inv.field.sent-as-a-notification', 'data.inv.fieldValue.yes'), 1));
  if (p.organizerAgreed) fields.push(enc(visible('data.inv.field.organizer-endorsed', 'data.inv.fieldValue.yes'), 1));
  if (isObject(p.documentRef)) {
    const ref = p.documentRef;
    fields.push(ref.titleSealed
      ? openable(enc(hiddenFromYou('data.inv.field.linked-document', sealedNote(audience)), 1), {
          form: 'text', sealed: ref.title, purpose: 'document-title', channel: audience === 'verified' ? 'verified' : 'all', binding: { author: '', parent: null, place: '' },
        })
      : enc(visible('data.inv.field.linked-document', ref.title), 1));
    fields.push(enc(visible('data.inv.field.linked-document-id', ref.id), 1));
  }
  if (p.strikeEvent) fields.push(enc(visible('data.inv.field.strike-announcement', p.strikeEvent), 1));
  if (p.meetingEvent) fields.push(enc(visible('data.inv.field.meeting-announcement', p.meetingEvent), 1));
  if (p.testEvent) fields.push(enc(visible('data.inv.field.test-announcement', p.testEvent), 1));
  if (isObject(p.roomMeeting)) {
    const m = p.roomMeeting;
    fields.push(enc(visible('data.inv.field.meeting-time', new Date(String(m.at)).toISOString()), 1));
    fields.push(enc(visible('data.inv.field.in-person-or-virtual', m.mode === 'virtual' ? 'data.inv.fieldValue.meeting-virtual' : 'data.inv.fieldValue.meeting-in-person'), 1));
    fields.push(enc(m.whereSealed
      ? openable(hiddenFromYou('data.inv.field.where-or-the-link', sealedNote('leads')), { form: 'text', sealed: m.where, purpose: 'meeting-details', channel: 'leads' })
      : visible('data.inv.field.where-or-the-link', m.where), 1));
    for (const a of Array.isArray(m.answers) ? m.answers.filter(isObject) : []) {
      fields.push(visible('data.inv.field.room-answer', { key: a.answer === 'yes' ? 'data.inv.fieldValue.room-answer-yes' : 'data.inv.fieldValue.room-answer-no', params: { name: a.name } }));
    }
  }
  if (p.threshold != null) fields.push(enc(visible('data.inv.field.poll-threshold', `${String(p.threshold)}%`), 1));
  if (p.managementResponse) fields.push(enc(visible('data.inv.field.management-response', 'data.inv.fieldValue.yes'), 1));
  if (p.postLabel === 'win') fields.push(enc(visible('data.inv.field.label-win', 'data.inv.fieldValue.yes'), 1));
  if (p.postLabel === 'whyIn') fields.push(enc(visible('data.inv.field.label-why-in', 'data.inv.fieldValue.yes'), 1));
  if (typeof p.labelSealed === 'string' && p.labelSealed) {
    fields.push(openable(enc(hiddenFromYou('data.inv.field.label', sealedNote(audience)), 1), {
      form: 'post-label', sealed: p.labelSealed, author: organizer ? 'organizer' : `@${String(p.authorHandle ?? '')}`, parent: isObject(p.replyTo) ? p.replyTo.id : null,
    }));
  }
  if (isObject(p.finalTotals)) {
    const t = p.finalTotals;
    const value = t.tookPart != null
      ? { key: 'data.inv.fieldValue.final-count-test', params: { committed: t.committed, tookPart: t.tookPart } }
      : p.meetingEvent
        ? { key: 'data.inv.fieldValue.final-count-meeting', params: { committed: t.committed } }
        : t.checkedIn != null
          ? { key: 'data.inv.fieldValue.final-count-strike', params: { committed: t.committed, checkedIn: t.checkedIn } }
          : { key: 'data.inv.fieldValue.final-count-strike-no-checkin', params: { committed: t.committed } };
    fields.push(enc(visible('data.inv.field.final-count', value), 1));
    for (const sh of Array.isArray(t.shifts) ? t.shifts.filter(isObject) : []) {
      fields.push(enc(visible('data.inv.field.strike-shift-totals', { key: 'data.inv.fieldValue.strike-shift-total', params: { start: sh.startsAt, end: sh.endsAt, count: sh.signedUp } }), 1));
    }
  }
  const actor = recorded ? fieldOf(recorded, 'data.inv.field.who-published-this-announcement') : undefined;
  if (actor) fields.push(actor);
  if (typeof p.editedAt === 'string') {
    fields.push(enc(visible('data.inv.field.when-this-was-last-edited', new Date(p.editedAt).toISOString(), 'data.inv.fieldNote.editing-a-post-records-when-and-the-feed-shows'), 1));
    const editor = recorded ? fieldOf(recorded, 'data.inv.field.who-last-edited-it') : undefined;
    if (editor) fields.push(editor);
  }
  const authority = recorded ? fieldOf(recorded, 'data.inv.field.authors-authority-when-posted') : undefined;
  fields.push(authority ?? enc(hiddenFromYou('data.inv.field.authors-authority-when-posted', 'data.inv.fieldNote.whether-this-posts-author-was-running-the'), 1));
  fields.push(dateField('data.inv.field.posted', String(p.createdAt)));
  const when = new Date(String(p.createdAt)).toISOString();
  const who = organizer ? (organizerName ? `${organizerName} (organizer)` : 'data.inv.titles.who.organizer') : member;
  const own = reader.participant && !organizer && p.authorHandle === reader.handle;
  return finished({ title: { key: 'data.inv.titles.message', params: { who, kind: kindOf(p), when } }, fields, ...(own ? { deletedOnLeave: true } : {}) });
}

function frozenFields(p: Json): Field[] {
  const options = Array.isArray(p.options) ? p.options : [];
  const label = (i: number) => (p.textSealed ? String(i + 1) : String(options[i] ?? `option ${i}`));
  const counts = new Map<number, number>();
  const scores = new Map<number, number[]>();
  for (const [position, entry] of (p.tally as unknown[]).entries()) {
    if (!isObject(entry)) continue;
    const i = typeof entry.optionIndex === 'number' ? entry.optionIndex : position;
    counts.set(i, typeof entry.count === 'number' ? entry.count : 0);
    if (Array.isArray(entry.scores)) scores.set(i, entry.scores.map((n) => (typeof n === 'number' ? n : 0)));
  }
  const fields: Field[] = [];
  if (p.pollAnswers === 'score') {
    options.forEach((_, i) => {
      const s = scores.get(i) ?? [];
      const given = s.reduce((a, b) => a + b, 0);
      if (given > 0) {
        const average = s.reduce((sum, n, k) => sum + n * (k + 1), 0) / given;
        fields.push(enc(visible('data.inv.field.poll-results-final', { key: 'data.inv.fieldValue.poll-score-result', params: { option: label(i), average: average.toFixed(1), count: counts.get(i) ?? 0 } }), 1));
      }
      fields.push(enc(visible('data.inv.field.poll-scores-final', {
        key: 'data.inv.fieldValue.poll-score-counts', params: { option: label(i), five: s[4] ?? 0, four: s[3] ?? 0, three: s[2] ?? 0, two: s[1] ?? 0, one: s[0] ?? 0 },
      }), 1));
    });
  } else {
    const results = options.map((_, i) => `${label(i)}: ${counts.get(i) ?? 0}`).join(', ');
    fields.push(encIfPresent(valueField('data.inv.field.poll-results-final', results || null), 1));
  }
  if (typeof p.responded === 'number') fields.push(enc(visible('data.inv.field.poll-responses', String(p.responded)), 1));
  return fields;
}

function mentionedNames(p: Json): string[] {
  const handles = Array.isArray(p.mentionHandles) ? p.mentionHandles.filter((h): h is string => typeof h === 'string') : [];
  const names = Array.isArray(p.mentionNames) ? p.mentionNames : [];
  return handles
    .map((h, i) => ({ h, name: textOf(names[i]) }))
    .sort((a, b) => a.h.localeCompare(b.h))
    .map((m) => m.name ?? m.h);
}

export function answerOf(p: Json): { kind: 'one'; index: number } | { kind: 'several'; indexes: number[] } | { kind: 'score'; scores: number[] } | null {
  if (Array.isArray(p.myScores)) return { kind: 'score', scores: p.myScores.map((s) => (typeof s === 'number' ? s : 0)) };
  if (Array.isArray(p.myChoiceIndexes)) return { kind: 'several', indexes: p.myChoiceIndexes.filter((n): n is number => typeof n === 'number') };
  if (typeof p.myResponseIndex === 'number') return { kind: 'one', index: p.myResponseIndex };
  return null;
}

function answerField(p: Json, answer: NonNullable<ReturnType<typeof answerOf>>): { label: string; text: string } {
  const sealed = p.textSealed === true;
  const options = Array.isArray(p.options) ? p.options : [];
  const label = (i: number) => (sealed ? String(i + 1) : String(options[i] ?? `option ${i}`));
  if (answer.kind === 'several') return { label: 'data.inv.field.your-choices', text: answer.indexes.map(label).join(', ') };
  if (answer.kind === 'score') {
    return { label: 'data.inv.field.your-scores', text: answer.scores.map((s, i) => (s > 0 ? `${label(i)}: ${s}` : null)).filter((l): l is string => l !== null).join(', ') };
  }
  return { label: 'data.inv.field.your-vote', text: label(answer.index) };
}

export function ownVoteRecord(p: Json, votedAt: string, readsChannel: boolean): DataRecord {
  const answer = answerOf(p)!;
  const sealed = p.textSealed === true;
  const asked = sealed ? storedOpening(p, true, readsChannel) : null;
  const options = Array.isArray(p.options) ? p.options : [];
  const optionAt = (i: number): Json =>
    asked && typeof options[i] === 'string'
      ? { form: 'text', sealed: options[i], purpose: 'poll-option', channel: asked.channel, binding: { author: (asked.binding as Json).author, parent: null, place: String(i) }, parentFrom: asked }
      : { text: sealed ? String(i + 1) : String(options[i] ?? `option ${i}`) };
  const parts: Json[] = [];
  if (answer.kind === 'several') answer.indexes.forEach((c, i) => { if (i > 0) parts.push({ text: ', ' }); parts.push(optionAt(c)); });
  else if (answer.kind === 'score') answer.scores.forEach((s, i) => { if (s <= 0) return; if (parts.length > 0) parts.push({ text: ', ' }); parts.push(optionAt(i), { text: `: ${s}` }); });
  else parts.push(optionAt(answer.index));
  const yours = answerField(p, answer);
  const poll = sealed
    ? (() => { const f = enc(hiddenFromYou('data.inv.field.poll', sealedNote(p.audience)), 1); return asked ? openable(f, asked) : f; })()
    : enc(visible('data.inv.field.poll', typeof p.question === 'string' ? p.question : 'data.inv.fieldValue.poll'), 1);
  const answerRow = enc(visible(yours.label, yours.text, sealed ? 'data.inv.fieldNote.the-options-are-sealed-so-your-answer-is' : undefined), 1);
  return finished({
    fields: [poll, asked && options.length > 0 ? openable(answerRow, { form: 'parts', parts }) : answerRow, dateField('data.inv.field.voted', votedAt)],
    deletedOnLeave: true,
  });
}

export function tallyRecord(p: Json, readsChannel: boolean): DataRecord {
  const sealed = p.textSealed === true;
  const options = Array.isArray(p.options) ? p.options : [];
  const label = (i: number) => (sealed ? String(i + 1) : String(options[i] ?? `option ${i}`));
  const fields: Field[] = [];
  if (sealed) {
    const f = enc(hiddenFromYou('data.inv.field.poll', sealedNote(p.audience)), 1);
    const asked = storedOpening(p, true, readsChannel);
    fields.push(asked ? openable(f, asked) : f);
  }
  fields.push({ label: 'data.inv.field.who-voted-which-way', value: '******', present: true, accessibleToAnyone: false, accessibleToYou: false, note: 'data.inv.fieldNote.stored-against-a-participant-id-but-revealed', fingerprintKey: 1 });
  const mine = answerOf(p);
  if (mine) {
    const yours = answerField(p, mine);
    fields.push({ ...enc(visible(yours.label, yours.text, sealed ? 'data.inv.fieldNote.the-options-are-sealed-so-your-answer-is' : undefined), 1), deletedOnLeave: true });
  }
  const tally = Array.isArray(p.tally) ? p.tally.filter(isObject) : [];
  for (const [position, entry] of tally.entries()) {
    const count = typeof entry.count === 'number' ? entry.count : 0;
    if (count === 0) continue;
    const i = typeof entry.optionIndex === 'number' ? entry.optionIndex : position;
    fields.push(p.pollAnswers === 'score'
      ? visible(label(i), { key: 'data.inv.fieldValue.poll-score-result', params: { option: label(i), average: typeof entry.average === 'number' ? entry.average.toFixed(1) : '0.0', count } })
      : visible(label(i), String(count)));
  }
  if (p.pollAnswers !== 'one' && p.pollAnswers != null && typeof p.responded === 'number' && p.responded > 0) fields.push(visible('data.inv.field.poll-responses', String(p.responded)));
  return finished({
    title: sealed || typeof p.question !== 'string' ? 'data.inv.pollVotes.unnamedPoll' : p.question,
    fields,
  });
}

export function agreementRecord(p: Json, agreedAt: string, readsChannel: boolean): DataRecord {
  const field = p.textSealed
    ? (() => {
        const f = enc(hiddenFromYou('data.inv.field.you-agreed-with', sealedNote(p.audience)), 1);
        const opening = storedOpening(p, p.type === 'poll', readsChannel);
        return opening ? openable(f, opening) : f;
      })()
    : enc(visible('data.inv.field.you-agreed-with', (typeof p.content === 'string' && p.content) || (typeof p.question === 'string' && p.question) || '(post)'), 1);
  return finished({ fields: [field, encIfPresent(dateField('data.inv.field.when', agreedAt), 1)], deletedOnLeave: true });
}
