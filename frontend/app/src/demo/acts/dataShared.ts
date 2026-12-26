// In the demo's Data tab, the records of conversations, Contact messages, reports, documents and suggestions,
// bookmarks, nominations and blocked addresses, each written the way the server writes it.
import { isObject, type Json } from './kit';
import { dateField, enc, encIfPresent, fieldOf, finished, hiddenFromYou, keyedOneWay, notStored, openable, visible, type DataRecord, type Field } from './dataFields';
import { sealedNote } from './dataPosts';

export function memberNameField(label: string, handle: string, name: unknown): Field {
  const field = enc(visible(label, handle), 1);
  return isObject(name) && typeof name.sealed === 'string' && typeof name.hash === 'string'
    ? openable(field, { form: 'name', handle: name.handle ?? handle, sealed: name.sealed, hash: name.hash })
    : field;
}

function teamSealedNote(team: boolean): string {
  return team ? 'data.inv.fieldNote.sealed-on-the-writers-device-for-the-member-and-the-team' : 'data.inv.fieldNote.sealed-on-the-writers-device-for-you-and-the-team';
}

export function teamMessageRecord(m: Json, thread: { handle: string; name: unknown }, team: boolean, recorded?: DataRecord, answeredAt?: string | null): DataRecord {
  const mine = m.mine === true;
  const author = String(m.authorHandle ?? '');
  const fields: Field[] = [];
  if (team) fields.push(memberNameField('data.inv.field.member', thread.handle, thread.name));
  fields.push(mine ? visible('data.inv.field.from', 'data.inv.fieldValue.you') : memberNameField('data.inv.field.from', author, m.authorSealedName));
  fields.push(m.bodySealed === true
    ? openable(enc(hiddenFromYou('data.inv.field.message', teamSealedNote(team)), 1), {
        form: 'team', sealed: m.body, thread: thread.handle, author, ...(team ? { side: 'team' } : {}),
      })
    : enc(visible('data.inv.field.message', m.body), 1));
  fields.push(dateField('data.inv.field.sent', String(m.createdAt)));
  fields.push(dateField('data.inv.field.when-this-was-last-edited', typeof m.editedAt === 'string' ? m.editedAt : null));
  const meeting = isObject(m.meeting) ? m.meeting : null;
  if (meeting) {
    fields.push(enc(visible('data.inv.field.meeting-time', new Date(String(meeting.at)).toISOString()), 1));
    fields.push(enc(visible('data.inv.field.in-person-or-virtual', meeting.mode === 'virtual' ? 'data.inv.fieldValue.meeting-virtual' : 'data.inv.fieldValue.meeting-in-person'), 1));
    fields.push(meeting.whereSealed
      ? openable(enc(hiddenFromYou('data.inv.field.where-or-the-link', teamSealedNote(team)), 1), {
          form: 'team', sealed: meeting.where, thread: thread.handle, author, purpose: 'meeting-details', ...(team ? { side: 'team' } : {}), at: meeting.at,
        })
      : enc(visible('data.inv.field.where-or-the-link', meeting.where), 1));
    fields.push(enc(visible(
      team ? 'data.inv.field.the-members-answer' : 'data.inv.field.your-answer',
      meeting.rsvp === 'yes' ? 'data.inv.fieldValue.meeting-can-come' : meeting.rsvp === 'no' ? 'data.inv.fieldValue.meeting-cannot-come' : 'data.inv.fieldValue.meeting-no-answer',
      team ? 'data.inv.fieldNote.their-answer-is-shown-to-them-and-the-organizing' : 'data.inv.fieldNote.your-answer-is-shown-to-you-and-the-organizing',
    ), 1));
    fields.push(encIfPresent(dateField('data.inv.field.marked-as-held', typeof meeting.heldAt === 'string' ? meeting.heldAt : null, 'data.inv.fieldNote.a-meeting-marked-held-counts-as-one'), 1));
    const answeredLabel = team ? 'data.inv.field.when-the-member-last-answered' : 'data.inv.field.when-you-last-answered';
    const answeredNote = team ? 'data.inv.fieldNote.kept-so-a-new-or-changed-answer-shows-this-conversation' : 'data.inv.fieldNote.kept-so-a-new-or-changed-answer-shows';
    const kept = recorded ? fieldOf(recorded, answeredLabel) : undefined;
    fields.push(answeredAt ? dateField(answeredLabel, answeredAt, answeredNote) : (kept ?? dateField(answeredLabel, null, answeredNote)));
  }
  if (isObject(m.trustShare) && typeof m.trustShare.count === 'number') fields.push(enc(visible('data.inv.field.shared-trust-count', String(m.trustShare.count)), 1));
  return finished({
    title: { key: 'data.inv.titles.message', params: { who: mine ? 'data.inv.titles.who.you' : `@${author}`, kind: meeting ? 'data.inv.titles.kind.meetingInvitation' : 'data.inv.titles.kind.message', when: new Date(String(m.createdAt)).toISOString() } },
    fields,
    ...(team ? {} : { deletedOnLeave: true }),
  });
}

export type SupportKind = 'contact' | 'report';

export function supportRecord(m: Json, kind: SupportKind, participant: boolean, recorded?: DataRecord): DataRecord {
  const admin = m.senderRole === 'admin';
  const from = admin
    ? (typeof m.adminDisplayName === 'string' && m.adminDisplayName ? { key: 'data.inv.fieldValue.collectivvsa-team-member', params: { name: m.adminDisplayName } } : 'data.inv.titles.who.collectivvsaTeam')
    : 'data.inv.fieldValue.you';
  const when = new Date(String(m.createdAt)).toISOString();
  const lastRead = recorded ? fieldOf(recorded, 'data.inv.field.last-read-this-conversation') : undefined;
  return finished({
    title: { key: 'data.inv.titles.message', params: admin ? { who: 'data.inv.titles.who.collectivvsaTeam', kind: 'data.inv.titles.kind.reply', when } : { who: 'data.inv.titles.who.you', kind: 'data.inv.titles.kind.message', when } },
    fields: [
      visible('data.inv.field.from', from),
      visible('data.inv.field.conversation', kind === 'report' ? 'data.inv.fieldValue.about-a-report-you-filed' : 'data.inv.fieldValue.contact-us'),
      enc(visible('data.inv.field.message', typeof m.body === 'string' ? m.body : 'data.inv.fieldValue.unavailable'), 1),
      dateField('data.inv.field.sent', when),
      dateField('data.inv.field.when-this-was-last-edited', typeof m.editedAt === 'string' ? m.editedAt : null),
      ...(lastRead ? [lastRead] : []),
    ],
    deletedOnLeave: participant,
  });
}

const REPORT_REASON: Record<string, string> = {
  illegal_csam: 'data.inv.fieldValue.illegal-content-child-safety',
  illegal_other: 'data.inv.fieldValue.illegal-activity',
  copyright: 'data.inv.fieldValue.copyright',
  harassment: 'data.inv.fieldValue.harassment-or-abuse',
  spam: 'data.inv.fieldValue.spam',
  other: 'data.inv.fieldValue.other',
};
const REPORT_KIND: Record<string, string> = { message: 'data.inv.fieldValue.chat-message', poll: 'data.inv.fieldValue.poll-kind', update: 'data.inv.fieldValue.update' };

export function reportRecord(post: Json, body: Json, at: string, participant: boolean): DataRecord {
  const sealed = post.textSealed === true;
  const kind = String(post.type ?? 'update');
  const copy = typeof body.reportedText === 'string' ? body.reportedText : typeof post.content === 'string' ? post.content : typeof post.question === 'string' ? post.question : '';
  return finished({
    fields: [
      visible('data.inv.field.reason', REPORT_REASON[String(body.reason)] ?? String(body.reason)),
      enc(visible('data.inv.field.reported-content-type', REPORT_KIND[kind] ?? kind), 1),
      enc(visible('data.inv.field.reported-content', copy, sealed ? 'data.inv.fieldNote.sent-by-your-app-as-it-opened-the-message' : undefined), 1),
      ...(sealed ? [enc(visible('data.inv.field.matched-what-the-writer-sent', typeof body.frankingKey === 'string' ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no', 'data.inv.fieldNote.checked-when-you-reported-it'), 1)] : []),
      enc(hiddenFromYou('data.inv.field.whether-the-author-was-running-the-initiative', 'data.inv.fieldNote.whether-the-person-you-reported-held'), 1),
      enc(visible('data.inv.field.your-note-to-the-team', typeof body.note === 'string' && body.note ? body.note : 'data.inv.fieldValue.none'), 1),
      visible('data.inv.field.status', 'data.inv.fieldValue.under-review'),
      visible('data.inv.field.reported', new Date(at).toISOString()),
      notStored('data.inv.field.teams-private-note', 'data.inv.fieldNote.the-team-has-not-attached-an-internal-note-to-2'),
    ],
    deletedOnLeave: participant,
  });
}

export function documentRecord(d: Json): DataRecord {
  const verified = d.verifiedOnly === true;
  const channel = verified ? 'verified' : 'all';
  const fields: Field[] = [];
  let title: unknown = 'data.inv.documents.sealedTitle';
  if (d.textSealed === true) {
    const note = sealedNote(verified ? 'verified' : 'all');
    const titleOpening = { form: 'text', sealed: d.title, purpose: 'document-title', channel, binding: { author: '', parent: null, place: '' } };
    fields.push(openable(enc(hiddenFromYou('data.inv.field.title', note), 1), titleOpening));
    fields.push(typeof d.body === 'string'
      ? openable(enc(hiddenFromYou('data.inv.field.contents-markdown', note), 1), { form: 'text', sealed: d.body, purpose: 'document-body', channel, binding: { author: '', parent: null, place: '' }, parentFrom: titleOpening })
      : enc(hiddenFromYou('data.inv.field.contents-markdown', note), 1));
  } else {
    title = d.title;
    fields.push(enc(visible('data.inv.field.title', d.title), 1));
    fields.push(enc(visible('data.inv.field.contents-markdown', d.body), 1));
  }
  fields.push(visible('data.inv.field.revision', String(d.version)));
  fields.push(dateField('data.inv.field.created', String(d.createdAt)));
  fields.push(dateField('data.inv.field.last-edited', String(d.updatedAt)));
  fields.push(visible('data.inv.field.visibility', verified ? 'data.inv.fieldValue.verified-members-and-the-organizing-team' : 'data.inv.fieldValue.shared-with-everyone'));
  return finished({ title, fields });
}

export function suggestionRecord(s: Json, doc: Json | null, organizer: boolean, readsChannel: boolean): DataRecord {
  const channel = doc?.verifiedOnly === true ? 'verified' : 'all';
  const author = typeof s.authorKey === 'string' ? s.authorKey : null;
  const handle = typeof s.suggesterHandle === 'string' ? s.suggesterHandle : null;
  const field = enc(hiddenFromYou('data.inv.field.proposed-text-markdown', 'data.inv.fieldNote.sealed-on-the-writers-device-together-with-its-note'), 1);
  const title = organizer
    ? (typeof s.suggesterUsername === 'string' ? { key: 'data.inv.documents.suggestionTitle.fromMember', params: { username: s.suggesterUsername } } : 'data.inv.documents.suggestionTitle.fromUnnamed')
    : 'data.inv.documents.suggestionTitle.yours';
  return finished({
    title,
    fields: [
      doc && author && handle && readsChannel && typeof doc.title === 'string'
        ? openable(field, {
            form: 'suggestion', sealed: s.proposedBody, handle, authorKey: author, channel,
            document: { form: 'text', sealed: doc.title, purpose: 'document-title', channel, binding: { author: '', parent: null, place: '' } },
          })
        : field,
      enc(author
        ? visible('data.inv.field.the-key-it-was-written-with', author, 'data.inv.fieldNote.worked-out-by-the-writers-app-from-their-own')
        : hiddenFromYou('data.inv.field.the-key-it-was-written-with', 'data.inv.fieldNote.worked-out-by-the-writers-app-from-their-own'), 1),
      visible('data.inv.field.document-version-you-edited', String(s.baseVersion ?? 1)),
      dateField('data.inv.field.suggested', String(s.createdAt)),
    ],
    deletedOnLeave: !organizer,
  });
}

export function bookmarkRecord(b: Json, participant: boolean): DataRecord {
  const audience = b.audience ?? 'all';
  const channel = audience === 'leads' ? 'leads' : audience === 'verified' ? 'verified' : 'all';
  const name = String(b.name ?? '');
  const global = b.scope === 'global';
  const nameField = b.nameSealed === true
    ? !global && name.startsWith('s1.')
      ? openable(enc(hiddenFromYou('data.inv.field.name', 'data.inv.fieldNote.sealed-on-your-device-to-your-own-key-so'), 1), { form: 'own-bookmark', sealed: name, postId: b.postId, channel })
      : openable(enc(hiddenFromYou('data.inv.field.name', sealedNote(audience)), 1), { form: 'text', sealed: name, purpose: 'bookmark-name', channel, binding: { author: '', parent: '', place: b.postId } })
    : enc(visible('data.inv.field.name', name), 1);
  return finished({
    fields: [
      nameField,
      visible('data.inv.field.visibility', global ? 'data.inv.fieldValue.shared-with-everyone' : 'data.inv.fieldValue.only-you'),
      ...(global ? [visible('data.inv.field.high-priority', b.highPriority === true ? 'Yes' : 'No')] : []),
      dateField('data.inv.field.added', String(b.createdAt)),
    ],
    deletedOnLeave: participant && !global,
  });
}

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
export function nominationRecord(t: Json): DataRecord {
  const handle = String(t.handle);
  const at = new Date(String(t.createdAt));
  return finished({
    fields: [
      memberNameField('data.inv.field.you-named', handle, t.sealedName),
      dateField('data.inv.field.named-on', at.toISOString()),
      dateField('data.inv.field.deleted-on', new Date(at.getTime() + THIRTY_DAYS).toISOString(), 'data.inv.fieldNote.each-one-is-deleted-thirty-days-after-it'),
    ],
    deletedOnLeave: true,
    action: { kind: 'withdraw_trust', handle },
  });
}

export function blockedRecord(e: Json): DataRecord {
  return finished({
    fields: [
      e.labelSealed === true && e.label !== null
        ? openable(enc(hiddenFromYou('data.inv.field.label', sealedNote('leads')), 1), { form: 'text', sealed: e.label, purpose: 'blocklist-label', channel: 'leads' })
        : enc(visible('data.inv.field.label', typeof e.label === 'string' ? e.label : '(no label)'), 1),
      keyedOneWay('data.inv.field.blocked-email'),
      encIfPresent(dateField('data.inv.field.added', typeof e.createdAt === 'string' ? e.createdAt : null), 1),
    ],
  });
}
