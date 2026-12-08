// Works out where a post is shown, as its reader sees it: its author, the parent it replies to, and its
// place. A sealed text opens only under the binding it was sealed with.
import type { Post } from '../api/types';
import { b64urlEncode, utf8 } from './bytes';
import { isHandle } from './handles';
import type { TextBinding } from './postText';

export function postBinding(
  post: Pick<Post, 'authorType' | 'authorHandle' | 'replyTo'> & { authorKey?: string | null; historySealed?: true; createdAt?: string },
  place = '',
): TextBinding {
  return { author: authorBinding(post), parent: post.replyTo?.id ?? null, place, ...historyBinding(post) };
}

// The organizers' words for an event's record are sealed for a purpose of their own (a reason when
// cancelled, a summary otherwise), in the place named by the record's kind and outcome.
export type PostWordsPurpose = 'post' | 'record-reason' | 'record-summary';
type RecordMarkers = { strikeEvent?: string | null; meetingEvent?: string | null; testEvent?: string | null };

export function recordOf(post: RecordMarkers): { kind: 'strike' | 'meeting' | 'test'; outcome: string } | null {
  if (post.strikeEvent) return { kind: 'strike', outcome: post.strikeEvent };
  if (post.meetingEvent) return { kind: 'meeting', outcome: post.meetingEvent };
  if (post.testEvent) return { kind: 'test', outcome: post.testEvent };
  return null;
}

export function recordWords(record: { kind: string; outcome: string }): { purpose: 'record-reason' | 'record-summary'; place: string } {
  return { purpose: record.outcome === 'cancelled' ? 'record-reason' : 'record-summary', place: `${record.kind}:${record.outcome}` };
}

export function postWords(
  post: Parameters<typeof postBinding>[0] & RecordMarkers,
): { purpose: PostWordsPurpose; binding: TextBinding } {
  const binding = postBinding(post);
  const record = post.historySealed ? null : recordOf(post);
  if (!record) return { purpose: 'post', binding };
  const words = recordWords(record);
  return { purpose: words.purpose, binding: { ...binding, place: words.place } };
}

export function editedWords(
  post: Parameters<typeof postBinding>[0] & RecordMarkers,
): { purpose: PostWordsPurpose; place: string } {
  const record = recordOf(post);
  return record ? recordWords(record) : { purpose: 'post', place: '' };
}

// The place of an organizing-team meeting is bound to the meeting's time, so it opens only on its own
// meeting.
export function meetingPlaceBinding(at: string): string {
  return `meeting at ${new Date(at).toISOString()}`;
}

// An event's sealed details are bound to its kind and time, and a shift's note to when the shift runs, so
// one cannot be shown on another.
const isoOf = (at: string): string => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? 'no time' : d.toISOString();
};
export function eventPlace(kind: 'strike' | 'meeting' | 'test', at: string): string {
  return `${kind} on ${isoOf(at)}`;
}
export function shiftPlace(startsAt: string, endsAt: string): string {
  return `shift ${isoOf(startsAt)} to ${isoOf(endsAt)}`;
}

// History the organizers' apps re-sealed is bound to the post's date as history, so it opens only as such.
export function historyBinding(post: { historySealed?: true; createdAt?: string }): { history?: string } {
  return post.historySealed && post.createdAt ? { history: new Date(post.createdAt).toISOString() } : {};
}

// The author: "organizer" for the organizer's voice, or a member's handle with the fingerprint of the key
// that wrote the text. A value not in handle form names no member, and the text opens for no one.
export function authorBinding(post: Pick<Post, 'authorType' | 'authorHandle'> & { authorKey?: string | null }): string {
  if (post.authorType === 'organizer') return 'organizer';
  return isHandle(post.authorHandle) ? `@${post.authorHandle}~${post.authorKey ?? ''}` : '@!';
}

// A public key's fingerprint: the first 16 bytes of a SHA-256 over it, in base64url.
export async function keyFingerprint(publicKey: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`cva key fingerprint v1|${publicKey}`)));
  return b64urlEncode(digest.subarray(0, 16));
}
