// The demo Data tab's building blocks: a field's four answers, its key, and the rows marked as sealed end to
// end, made the way the server makes them, so a row the visitor adds reads like every recorded one.
import type { Json } from './kit';

export const REDACTED = '******';
export const NOT_STORED = '—';
export const DATA_PAGE_SIZE = 25;

export type Field = Json;
export type DataRecord = Json;

export const visible = (label: unknown, value: unknown, note?: unknown): Field => ({ label, value, present: true, accessibleToAnyone: true, accessibleToYou: true, note });
export const hiddenFromYou = (label: unknown, note?: unknown): Field => ({ label, value: REDACTED, present: true, accessibleToAnyone: true, accessibleToYou: false, note });
export const oneWay = (label: unknown, note?: unknown): Field => ({ label, value: REDACTED, present: true, accessibleToAnyone: false, accessibleToYou: false, note });
export const keyedOneWay = (label: unknown, note?: unknown): Field => ({ ...oneWay(label, note), fingerprintKey: 1 });
export const notStored = (label: unknown, note?: unknown): Field => ({ label, value: NOT_STORED, present: false, accessibleToAnyone: false, accessibleToYou: false, note });
export const enc = (field: Field, key: 1 | 2): Field => ({ ...field, encKey: key });
export const encIfPresent = (field: Field, key: 1 | 2): Field => (field.present ? enc(field, key) : field);
export const openable = (field: Field, opens: Json): Field => ({ ...field, opens });
export const dateField = (label: unknown, iso: string | null | undefined, note?: unknown): Field =>
  iso ? visible(label, new Date(iso).toISOString(), note) : notStored(label, note);
export const valueField = (label: unknown, value: string | null | undefined, note?: unknown): Field =>
  value == null ? notStored(label, note) : visible(label, value, note);
export const yesNo = (b: boolean): string => (b ? 'Yes' : 'No');

export const copyKey = (c: unknown): string | null =>
  typeof c === 'string' ? c : c && typeof c === 'object' && 'key' in c ? String((c as Json).key) : null;

export const SEALED_NOTES: ReadonlySet<string> = new Set([
  'data.inv.fieldNote.each-members-display-name-sealed-on-their-phone-with',
  'data.inv.fieldNote.each-members-display-name-sealed-to-their-own-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-rooms-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-verified-chats-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-for-you-and-the-team',
  'data.inv.fieldNote.sealed-on-the-writers-device-for-the-member-and-the-team',
  'data.inv.fieldNote.your-display-name-sealed-on-your-phone-with-the',
  'data.inv.fieldNote.your-display-name-sealed-on-your-phone-to-your',
  'data.inv.fieldNote.sealed-on-the-writers-device-together-with-its-note',
  'data.inv.fieldNote.sealed-on-your-device-to-your-own-key-so',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-groups-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-rooms-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-verified-chats-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-for-you-and-the-team',
  'data.inv.fieldNote.written-before-sealing-sealed-later-for-the-member-and-the-team',
  'data.inv.fieldNote.written-before-sealing-sealed-later-together-with-its-note',
]);
export const SEALED_KEY_LABELS: ReadonlySet<string> = new Set([
  'data.inv.field.invite-words',
  'data.inv.field.your-copy-of-the-group-key',
  'data.inv.field.copies-handed-to-you',
  'data.inv.field.other-members-copies',
  'data.inv.field.your-apps-record-of-each-members-key',
  'data.inv.field.other-members-records-of-keys',
  'data.inv.field.your-copy-of-the-room-key',
  'data.inv.field.a-copy-of-the-room-key-left-for-you',
  'data.inv.field.other-leads-copies-of-the-room-key',
  'data.inv.field.your-copy-of-the-verified-chats-key',
  'data.inv.field.a-copy-of-the-verified-chats-key-left-for-you',
  'data.inv.field.other-copies-of-the-verified-chats-key',
  'data.inv.field.the-organizing-teams-private-keys',
]);
export const SEALED_WHEN_STORED_NOTES: ReadonlySet<string> = new Set([
  'data.inv.fieldNote.kept-only-sealed-their-app-seals-their-display-name',
]);

const isSealed = (f: Field): boolean =>
  (f.encKey === 1 && SEALED_NOTES.has(copyKey(f.note) ?? '')) ||
  (f.present === true && f.encKey === 1 && SEALED_WHEN_STORED_NOTES.has(copyKey(f.note) ?? '')) ||
  (f.present === true && SEALED_KEY_LABELS.has(copyKey(f.label) ?? ''));

export function finished(record: DataRecord): DataRecord {
  const fields = (record.fields as Field[]).map((f) => {
    const out: Field = {};
    for (const [k, v] of Object.entries(f)) if (v !== undefined) out[k] = v;
    return isSealed(out) ? { ...out, sealed: true } : out;
  });
  const out: DataRecord = {};
  for (const [k, v] of Object.entries(record)) if (v !== undefined) out[k] = k === 'fields' ? fields : v;
  return out;
}

export const titleKey = (record: DataRecord): string | null => copyKey(record.title);

export const fieldOf = (record: DataRecord, label: string): Field | undefined =>
  (record.fields as Field[]).find((f) => copyKey(f.label) === label);
