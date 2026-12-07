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

export function meetingPlaceBinding(at: string): string {
  return `meeting at ${new Date(at).toISOString()}`;
}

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

export function historyBinding(post: { historySealed?: true; createdAt?: string }): { history?: string } {
  return post.historySealed && post.createdAt ? { history: new Date(post.createdAt).toISOString() } : {};
}

export function authorBinding(post: Pick<Post, 'authorType' | 'authorHandle'> & { authorKey?: string | null }): string {
  if (post.authorType === 'organizer') return 'organizer';
  return isHandle(post.authorHandle) ? `@${post.authorHandle}~${post.authorKey ?? ''}` : '@!';
}

export async function keyFingerprint(publicKey: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`cva key fingerprint v1|${publicKey}`)));
  return b64urlEncode(digest.subarray(0, 16));
}
