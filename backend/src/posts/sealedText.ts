// Text sealed in members' browsers, which the server cannot read: the form and largest size it checks, the
// franking check for reports, and the rule that new sealed text uses the newest key of its channel.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// The sealed form: the key's epoch, a 12-byte IV and the ciphertext with its tag. Only the epoch and the
// IV can be read without the key.
export const SEALED_TEXT = '^e2\\.[1-9][0-9]{0,8}\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,}$';

export const PLAIN_LIMITS = { post: 5000, pollQuestion: 500, pollOption: 100, details: 2000, description: 2000 } as const;

export const SEALED_POST_MAX = 20_145;

export const SEALED_REASON_MAX = 8_145;

export const SEALED_DETAILS_MAX = 8_145;

export const SEALED_SHIFT_NOTE_MAX = 545;

export const SEALED_DESCRIPTION_MAX = 8_145;

export const SEALED_TEST_ACTION_MAX = 945;

export const SEALED_AREA_NAME_MAX = 385;

export const SEALED_POST_LABEL_MAX = 185;

export const SEALED_BOOKMARK_NAME_MAX = 465;

export const SEALED_BLOCKLIST_LABEL_MAX = 465;

export const OWN_SEALED_BOOKMARK_NAME = '^s[12]\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,343}$';

export const SEALED_USERNAME_MAX = 273;

export const SELF_SEALED_USERNAME = '^s[12]\\.[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,152}$';

export const SEALED_DOCUMENT_TITLE_MAX = 945;
export const SEALED_DOCUMENT_BODY_MAX = 400_145;
export const SEALED_DOCUMENT_NOTE_MAX = 8_145;

const SUGGESTION_ENVELOPE_JSON_MAX = 2 * SEALED_DOCUMENT_BODY_MAX + SEALED_DOCUMENT_NOTE_MAX + 20;
export const SEALED_SUGGESTION_MAX =
  't1.'.length + 9 + 1 + 16 + 1 + Math.ceil(((SUGGESTION_ENVELOPE_JSON_MAX + 16) * 4) / 3) + 6 + 2 * (200 + 1451 + 120);
export const SUGGESTION_BODY_LIMIT = 2 * 1024 * 1024;

export const SEALED_MEETING_WHERE_MAX = 1_345;

export const SEALED_QUESTION_MAX = 2_145;
export const SEALED_OPTION_MAX = 545;

// Franking: the author's app sends a tag, an HMAC-SHA-256 under a key sealed inside the text. The server
// keeps the tag with the post. A member who reports the text sends its words and the key to be checked.
export const FRANKING_VALUE = '^[A-Za-z0-9_-]{43}$';

// A member's sealed text names its author by handle and the fingerprint of the key that wrote it. Text in
// the organizer's voice names only "organizer", so it does not show which of the organizers wrote it.
export const AUTHOR_KEY = '^[A-Za-z0-9_-]{22}$';

// A public key's fingerprint: the first 16 bytes of a SHA-256 over it, in base64url.
export function keyFingerprint(publicKey: string): string {
  return createHash('sha256').update(`cva key fingerprint v1|${publicKey}`, 'utf8').digest().subarray(0, 16).toString('base64url');
}

export function sealedAuthor(post: { authorType: string; authorHandle: string | null; authorKey?: string | null }): string {
  return post.authorType === 'organizer' ? 'organizer' : `@${post.authorHandle ?? ''}~${post.authorKey ?? ''}`;
}

export interface FrankingContext {
  initiativeId: string;
  purpose: 'post' | 'record-reason' | 'record-summary' | 'poll-question' | 'poll-option' | 'team-message' | 'document-suggestion' | 'document-base' | 'document-note';
  channel: 'all' | 'leads' | 'verified';
  author: string;
  place?: string;
  history?: string;
}

export function recordWords(meta: { strikeEvent?: string | null; meetingEvent?: string | null; testEvent?: string | null }): { purpose: 'record-reason' | 'record-summary'; place: string } | null {
  const record = meta.strikeEvent
    ? { kind: 'strike', outcome: meta.strikeEvent }
    : meta.meetingEvent
      ? { kind: 'meeting', outcome: meta.meetingEvent }
      : meta.testEvent
        ? { kind: 'test', outcome: meta.testEvent }
        : null;
  if (!record) return null;
  return { purpose: record.outcome === 'cancelled' ? 'record-reason' : 'record-summary', place: `${record.kind}:${record.outcome}` };
}

const isoOf = (at: string | Date | null): string => {
  const d = at === null ? new Date(NaN) : new Date(at);
  return Number.isNaN(d.getTime()) ? 'no time' : d.toISOString();
};
export function eventPlace(kind: 'strike' | 'meeting' | 'test', at: string | Date | null): string {
  return `${kind} on ${isoOf(at)}`;
}
export function shiftPlace(startsAt: string, endsAt: string): string {
  return `shift ${isoOf(startsAt)} to ${isoOf(endsAt)}`;
}

export function sealedEpoch(sealed: string): number | null {
  if (!new RegExp(SEALED_TEXT).test(sealed)) return null;
  return Number(sealed.split('.')[1]);
}

// The additional data a text was sealed with: group, epoch, purpose, channel, author and place, and a date
// for re-sealed history.
export function frankingLabel(context: FrankingContext, epoch: number): string {
  const label = `cva text v3|${context.initiativeId}|${epoch}|${context.purpose}|${context.channel}|${context.author}|${context.place ?? ''}`;
  return context.history === undefined ? label : `${label}|history|${context.history}`;
}

export function frankingTagOf(frankingKey: Buffer, label: string, text: string): string {
  return createHmac('sha256', frankingKey).update(`cva frank v1|${label}|${text}`, 'utf8').digest('base64url');
}

// Checks a reported text and key against the stored tag, compared in constant time. Anything malformed
// counts as not matching.
export function frankingMatches(params: { context: FrankingContext; sealed: string; tag: string | null; text: string; frankingKey: string }): boolean {
  const value = new RegExp(FRANKING_VALUE);
  const epoch = sealedEpoch(params.sealed);
  if (epoch === null || params.tag === null || !value.test(params.tag) || !value.test(params.frankingKey)) return false;
  const key = Buffer.from(params.frankingKey, 'base64url');
  const expected = Buffer.from(params.tag, 'base64url');
  const actual = Buffer.from(frankingTagOf(key, frankingLabel(params.context, epoch), params.text), 'base64url');
  return key.length === 32 && expected.length === 32 && timingSafeEqual(expected, actual);
}

// Whether any of the texts is sealed under a key other than the newest of its channel: the group key in
// the feed, the room key in the organizers' room, the Verified chat's key there. Such text is refused, so
// words written after a key is renewed are not sealed under a key someone who left still holds.
export const KEY_NOT_NEWEST = 'key_not_newest';
export type SealedChannel = 'all' | 'leads' | 'verified';
const EPOCH_TABLE: Record<SealedChannel, string> = { all: 'group_key_epochs', leads: 'room_key_epochs', verified: 'verified_key_epochs' };

export async function sealedUnderOldKey(
  db: { query: <R extends object>(sql: string, params: unknown[]) => Promise<{ rows: R[] }> },
  initiativeId: string,
  channel: SealedChannel,
  sealed: ReadonlyArray<string | null | undefined>,
): Promise<boolean> {
  const texts = sealed.filter((t): t is string => typeof t === 'string');
  if (texts.length === 0) return false;
  const { rows } = await db.query<{ newest: number | null }>(`select max(epoch) as newest from ${EPOCH_TABLE[channel]} where initiative_id = $1`, [initiativeId]);
  const newest = rows[0]?.newest ?? null;
  if (newest === null) return false;
  return texts.some((t) => sealedEpoch(t) !== newest);
}
