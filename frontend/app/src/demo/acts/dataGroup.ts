// In the demo's Data tab, the rows of a member's own record and of the group's that a visitor can change:
// stepping forward and area, display settings, joining settings, events, shifts and the Verified chat's own.
import { isObject, type Json } from './kit';
import { copyKey, dateField, enc, encIfPresent, fieldOf, finished, hiddenFromYou, keyedOneWay, notStored, openable, valueField, visible, yesNo, type DataRecord, type Field } from './dataFields';
import { sealedNote } from './dataPosts';

const isoOf = (at: unknown) => new Date(String(at)).toISOString();
export const SEALED_NAME_LABEL = 'data.inv.field.username-sealed-with-the-group-key';
export const eventPlace = (kind: 'strike' | 'meeting' | 'test', at: unknown): string => `${kind} on ${isoOf(at)}`;
const shiftPlace = (start: unknown, end: unknown): string => `shift ${isoOf(start)} to ${isoOf(end)}`;
const ROUNDED = 'data.inv.fieldNote.rounded-up-to-the-next-five-minute-update';

export const LADDER_VALUE = [
  'data.inv.fieldValue.ladder-private',
  'data.inv.fieldValue.ladder-open-to-an-in-person-talk',
  'data.inv.fieldValue.ladder-fine-for-the-group-to-know',
  'data.inv.fieldValue.ladder-ready-to-put-a-name-on-something-public',
];
export const ORGANIZING_LABELS = [
  'data.inv.field.stepping-forward-level',
  'data.inv.field.when-the-level-last-changed',
  'data.inv.field.level-shown-before-the-last-change',
  'data.inv.field.area',
  'data.inv.field.when-the-area-last-changed',
  'data.inv.field.area-counted-before-the-last-change',
  'data.inv.field.identity-verified-in-person',
] as const;

export interface OrganizingMeta {
  level?: number;
  levelChangedAt?: string;
  previousLevel?: number;
  area?: string | null;
  areaChangedAt?: string;
  previousArea?: string | null;
  verifiedAt?: string;
}

function areaField(label: string, areas: Json[], id: string | null | undefined, note?: string): Field {
  const place = id ? areas.findIndex((a) => a.id === id) : -1;
  const area = place === -1 ? undefined : areas[place];
  const value = !area ? 'data.inv.fieldValue.no-area' : area.nameSealed ? { key: 'data.inv.fieldValue.area-in-place', params: { place: place + 1 } } : area.name;
  const field = visible(label, value, note);
  return area?.nameSealed ? openable(field, { form: 'text', sealed: area.name, purpose: 'area-name', channel: 'all' }) : field;
}

export function ownOrganizingFields(meta: OrganizingMeta | null, areas: Json[]): Field[] {
  const own = (f: Field): Field => (f.present ? { ...enc(f, 1), deletedOnLeave: true } : f);
  const level = typeof meta?.level === 'number' ? meta.level : null;
  const previous = typeof meta?.previousLevel === 'number' ? meta.previousLevel : null;
  return [
    own(level !== null ? visible(ORGANIZING_LABELS[0], LADDER_VALUE[level], 'data.inv.fieldNote.your-own-choice-levels-2-and-3-show-your') : notStored(ORGANIZING_LABELS[0], 'data.inv.fieldNote.you-have-not-chosen-a-level-so-you-are')),
    own(dateField(ORGANIZING_LABELS[1], meta?.levelChangedAt ?? null)),
    own(previous !== null ? visible(ORGANIZING_LABELS[2], LADDER_VALUE[previous], 'data.inv.fieldNote.kept-so-a-raise-shows-at-the-next-five') : notStored(ORGANIZING_LABELS[2])),
    own(meta && meta.area !== undefined ? areaField(ORGANIZING_LABELS[3], areas, meta.area, 'data.inv.fieldNote.your-own-choice-nobody-is-shown-it-only') : notStored(ORGANIZING_LABELS[3], 'data.inv.fieldNote.you-have-not-chosen-an-area')),
    own(dateField(ORGANIZING_LABELS[4], meta?.areaChangedAt ?? null)),
    own(meta && meta.previousArea !== undefined ? areaField(ORGANIZING_LABELS[5], areas, meta.previousArea, 'data.inv.fieldNote.kept-so-a-change-counts-at-the-next-five') : notStored(ORGANIZING_LABELS[5])),
    own(dateField(ORGANIZING_LABELS[6], meta?.verifiedAt ?? null, 'data.inv.fieldNote.marked-by-the-organizing-team-after-a-private')),
  ];
}

export function organizingMetaOf(record: DataRecord, areas: Json[]): OrganizingMeta {
  const meta: OrganizingMeta = {};
  const levelOf = (label: string) => {
    const f = fieldOf(record, label);
    const i = f?.present ? LADDER_VALUE.indexOf(String(copyKey(f.value))) : -1;
    return i === -1 ? undefined : i;
  };
  const dateOf = (label: string) => {
    const f = fieldOf(record, label);
    return f?.present && typeof f.value === 'string' ? f.value : undefined;
  };
  const areaOf = (label: string): string | null | undefined => {
    const f = fieldOf(record, label);
    if (!f?.present) return undefined;
    const v = f.value;
    if (copyKey(v) === 'data.inv.fieldValue.no-area') return null;
    if (isObject(v) && isObject(v.params) && typeof v.params.place === 'number') return String(areas[v.params.place - 1]?.id ?? '');
    return String(areas.find((a) => a.name === v)?.id ?? '');
  };
  meta.level = levelOf(ORGANIZING_LABELS[0]);
  meta.levelChangedAt = dateOf(ORGANIZING_LABELS[1]);
  meta.previousLevel = levelOf(ORGANIZING_LABELS[2]);
  meta.area = areaOf(ORGANIZING_LABELS[3]);
  meta.areaChangedAt = dateOf(ORGANIZING_LABELS[4]);
  meta.previousArea = areaOf(ORGANIZING_LABELS[5]);
  meta.verifiedAt = dateOf(ORGANIZING_LABELS[6]);
  for (const k of Object.keys(meta) as Array<keyof OrganizingMeta>) if (meta[k] === undefined) delete meta[k];
  return meta;
}

export function ownDisplayFields(settings: Json | null): Field[] {
  const labels = ['data.inv.field.app-language', 'data.inv.field.light-or-dark', 'data.inv.field.theme'];
  if (!settings) return labels.map((label) => notStored(label, 'data.inv.fieldNote.you-have-not-changed-this-while-signed-in'));
  const note = 'data.inv.fieldNote.your-own-choice-kept-so-it-applies-on';
  const own = (f: Field): Field => ({ ...enc(f, 1), deletedOnLeave: true });
  return [
    own(visible(labels[0], settings.language === 'es' ? 'data.inv.fieldValue.spanish' : 'data.inv.fieldValue.english', note)),
    own(visible(labels[1], settings.mode === 'light' ? 'data.inv.fieldValue.light' : 'data.inv.fieldValue.dark', note)),
    own(visible(labels[2], settings.theme, note)),
  ];
}

export function detailsField(label: string, value: unknown, sealed: boolean, purpose: 'strike-details' | 'meeting-details', at: unknown, channel: 'all' | 'verified' = 'all'): Field {
  return sealed && typeof value === 'string'
    ? openable(enc(hiddenFromYou(label, sealedNote(channel === 'verified' ? 'verified' : 'all')), 1), {
        form: 'text', sealed: value, purpose, channel, binding: { author: '', parent: '', place: eventPlace(purpose === 'strike-details' ? 'strike' : 'meeting', at) },
      })
    : encIfPresent(valueField(label, typeof value === 'string' ? value : null), 1);
}

export function shiftField(label: string, s: Json, channel: 'all' | 'verified' = 'all', opens = true): Field {
  const note = typeof s.note === 'string' && s.note ? s.note : null;
  const value = note && s.noteSealed
    ? { key: 'data.inv.fieldValue.strike-shift-with-sealed-note', params: { start: s.startsAt, end: s.endsAt } }
    : note
      ? { key: 'data.inv.fieldValue.strike-shift-with-note', params: { start: s.startsAt, end: s.endsAt, note } }
      : { key: 'data.inv.fieldValue.strike-shift', params: { start: s.startsAt, end: s.endsAt } };
  const field = enc(visible(label, value), 1);
  return note && s.noteSealed && opens
    ? openable(field, {
        form: 'copy', key: 'data.inv.fieldValue.strike-shift-with-note', params: { start: s.startsAt, end: s.endsAt },
        sealedParams: { note: { form: 'text', sealed: note, purpose: 'shift-note', channel, binding: { author: '', parent: '', place: shiftPlace(s.startsAt, s.endsAt) } } },
      })
    : field;
}

export function majorityTestField(test: Json | null, channel: 'all' | 'verified' = 'all'): Field {
  if (!test) return notStored('data.inv.field.majority-test', 'data.inv.fieldNote.no-majority-test-is-running');
  const params = { date: test.date, target: test.targetPct, size: test.workforceSize };
  const field = enc(visible('data.inv.field.majority-test', test.actionSealed
    ? { key: 'data.inv.fieldValue.majority-test-running-sealed', params }
    : { key: 'data.inv.fieldValue.majority-test-running', params: { action: test.action, ...params } }, 'data.inv.fieldNote.the-running-majority-test-what-the-group'), 1);
  return test.actionSealed
    ? openable(field, {
        form: 'copy', key: 'data.inv.fieldValue.majority-test-running', params,
        sealedParams: { action: { form: 'text', sealed: test.action, purpose: 'test-action', channel, binding: { author: '', parent: '', place: eventPlace('test', test.date) } } },
      })
    : field;
}

export function areasField(areas: Json[]): Field {
  if (areas.length === 0) return notStored('data.inv.field.areas', 'data.inv.fieldNote.the-organizing-team-has-not-defined-any');
  const anySealed = areas.some((a) => a.nameSealed);
  const field = enc(visible('data.inv.field.areas', areas.map((a, i) => {
    const name = a.nameSealed ? String(i + 1) : String(a.name);
    return a.estimate != null ? `${name} (~${String(a.estimate)})` : name;
  }).join(', '), anySealed ? 'data.inv.fieldNote.the-areas-the-organizing-team-defined-their' : 'data.inv.fieldNote.the-areas-the-organizing-team-defined-each'), 1);
  if (!anySealed) return field;
  const parts: Json[] = [];
  areas.forEach((a, i) => {
    if (i > 0) parts.push({ text: ', ' });
    parts.push(a.nameSealed ? { form: 'text', sealed: a.name, purpose: 'area-name', channel: 'all' } : { text: a.name });
    if (a.estimate != null) parts.push({ text: ` (~${String(a.estimate)})` });
  });
  return openable(field, { form: 'parts', parts });
}

export function coverageField(building: unknown): Field {
  return building
    ? enc(visible('data.inv.field.coverage-building', building === 'office' ? 'data.inv.fieldValue.coverage-office' : 'data.inv.fieldValue.coverage-factory', 'data.inv.fieldNote.the-building-the-coverage-card-draws-the'), 1)
    : notStored('data.inv.field.coverage-building', 'data.inv.fieldNote.the-organizing-team-has-not-picked-a');
}

export function inviteEndingField(changed: boolean, ending: string | null): Field {
  const label = 'data.inv.field.second-part-of-the-invite-code';
  if (!changed) return notStored(label, 'data.inv.fieldNote.the-invite-code-has-not-been-changed');
  const note = 'data.inv.fieldNote.added-when-the-organizer-changes-the-invite-code';
  return enc(ending === null ? hiddenFromYou(label, note) : visible(label, ending, note), 1);
}

export function joiningFields(summary: Json, hasVerified: boolean): Field[] {
  const shown = summary.codeIsEnough === true || summary.codeJoinPaused === true || summary.postingConfirmedOnly === true || hasVerified;
  if (!shown) return [];
  return [
    enc(visible('data.inv.field.let-people-join-with-the-code-alone', yesNo(summary.codeIsEnough === true), 'data.inv.fieldNote.whether-people-can-join-with-the-code-alone'), 1),
    enc(visible('data.inv.field.pause-joining-with-the-code-alone', yesNo(summary.codeJoinPaused === true)), 1),
    enc(visible('data.inv.field.only-verified-members-can-post', yesNo(summary.postingConfirmedOnly === true)), 1),
    ...(summary.codeIsEnough === true || hasVerified ? [keyedOneWay('data.inv.field.work-accounts-and-emails-that-verified-a', 'data.inv.fieldNote.fingerprints-that-stop-one-account-or-email')] : []),
  ];
}

export interface VerifiedOwn {
  committed: boolean;
  committedFrom?: string | null;
  tookPart?: boolean;
  tookPartFrom?: string | null;
  checkedIn?: Field;
}

export function verifiedEventRecord(kind: 'meeting' | 'strike' | 'test', event: Json, own: VerifiedOwn, totals: { committed: number; tookPart: number }, shifts: Json[]): DataRecord {
  const rounded = (label: string, at: string | null | undefined) => (at ? [{ ...dateField(label, at, ROUNDED), deletedOnLeave: true }] : []);
  const ownFields: Field[] = kind === 'test'
    ? [
        { ...visible('data.inv.field.you-said-you-are-in', yesNo(own.committed)), deletedOnLeave: own.committed },
        ...rounded('data.inv.field.counted-from-you-are-in', own.committedFrom),
        { ...visible('data.inv.field.you-said-you-did-it', yesNo(own.tookPart === true)), deletedOnLeave: own.tookPart === true },
        ...rounded('data.inv.field.counted-from-you-did-it', own.tookPartFrom),
      ]
    : kind === 'strike'
      ? [
          { ...visible('data.inv.field.you-committed-to-the-strike', yesNo(own.committed)), deletedOnLeave: own.committed },
          ...rounded('data.inv.field.when-you-committed-to-the-strike', own.committedFrom),
          own.checkedIn ?? visible('data.inv.field.checked-in', 'data.inv.fieldValue.no'),
        ]
      : [
          { ...visible('data.inv.field.you-rsvpd-to-the-meeting', yesNo(own.committed)), deletedOnLeave: own.committed },
          ...rounded('data.inv.field.when-you-rsvpd', own.committedFrom),
        ];
  const eventFields: Field[] = kind === 'test'
    ? [
        majorityTestField(event, 'verified'),
        visible('data.inv.field.total-said-they-are-in', String(totals.committed)),
        visible('data.inv.field.total-said-they-did-it', String(totals.tookPart)),
        keyedOneWay('data.inv.field.who-answered-the-majority-test', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
      ]
    : kind === 'strike'
      ? [
          enc(dateField('data.inv.field.strike-date', String(event.at)), 1),
          enc(dateField('data.inv.field.strike-end', typeof event.end === 'string' ? event.end : null), 1),
          detailsField('data.inv.field.strike-details', event.details, event.detailsSealed === true, 'strike-details', event.at, 'verified'),
          visible('data.inv.field.check-in-enabled', yesNo(event.checkinStarted === true)),
          visible('data.inv.field.total-strike-commitments', String(totals.committed)),
          keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
          ...shifts.map((s) => shiftField('data.inv.field.strike-shifts', s, 'verified')),
        ]
      : [
          enc(dateField('data.inv.field.meeting-date', String(event.at)), 1),
          enc(dateField('data.inv.field.meeting-end', typeof event.end === 'string' ? event.end : null), 1),
          detailsField('data.inv.field.meeting-details', event.details, event.detailsSealed === true, 'meeting-details', event.at, 'verified'),
          visible('data.inv.field.total-meeting-rsvps', String(totals.committed)),
          keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
        ];
  const title = kind === 'meeting' ? 'data.inv.verified.meetingTitle' : kind === 'strike' ? 'data.inv.verified.strikeTitle' : 'data.inv.verified.testTitle';
  return finished({ title, fields: [...eventFields, ...ownFields] });
}
