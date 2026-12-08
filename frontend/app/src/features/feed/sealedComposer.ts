// Seals what is written in a chat, in the browser, before it is sent: messages, polls, the organizers'
// words for event records, event details, shift notes, bookmark names and team meetings. Each is sealed
// with a key held here, and without one nothing is sent.
import { ApiError } from '../../api/client';
import type { EventDetailsBody } from '../../api/initiatives';
import { MEDIA_UPLOADS_ENABLED } from '../../config/features';
import { heldSession } from '../../crypto/groupKeyStore';
import { heldRoomKeys } from '../../crypto/roomKeyStore';
import { heldVerifiedKeys } from '../../crypto/verifiedKeyStore';
import { heldPublicKey } from '../../crypto/memberKeys';
import { eventPlace, keyFingerprint, meetingPlaceBinding, recordWords, shiftPlace, type PostWordsPurpose } from '../../crypto/postBinding';
import { heldOwnPair, sealOwnBookmarkName } from '../../crypto/ownBookmarkNames';
import { b64urlEncode, randomBytes } from '../../crypto/bytes';
import { NO_BINDING, sealMessage, sealText, type TextBinding, type TextChannel } from '../../crypto/postText';

export const SEALING_LOCKED = 'inviteWords.lockedMessage';

// The server cannot count the characters of sealed text, so each field's length limit is applied here
// before sealing.
export const TEXT_LIMITS = { post: 5000, question: 500, option: 100, reason: 2000, details: 2000, action: 200, note: 100, area: 60, where: 300, bookmark: 80, description: 2000, blocklistLabel: 80, postLabel: 10 } as const;
export const TEXT_TOO_LONG = 'text_too_long';
export function refuseTooLong(text: string, limit: number): void {
  if (text.length > limit) throw new ApiError(400, TEXT_TOO_LONG);
}

export const SEALING_AUTHOR_UNKNOWN = 'sealing_author_unknown';

export function writerAuthor(writer: { role: 'organizer' } | { role: 'member'; handle: string | null }): string | null {
  if (writer.role === 'organizer') return 'organizer';
  return writer.handle ? `@${writer.handle}` : null;
}

async function bindingFor(author: string | null, parent = ''): Promise<TextBinding> {
  if (author === null) throw new ApiError(409, SEALING_AUTHOR_UNKNOWN);
  return { author: await withOwnKey(author), parent, place: '' };
}

// A member's text is sealed under their @handle and the fingerprint of the public key this tab holds,
// worked out here and never taken from the server. Text in the organizer's voice names only "organizer".
export async function withOwnKey(author: string): Promise<string> {
  if (!author.startsWith('@')) return author;
  const held = heldSession();
  const publicKey = held ? heldPublicKey(held.initiativeId, held.subjectId) : null;
  if (!publicKey) throw new ApiError(409, SEALING_LOCKED);
  return `${author.split('~')[0]}~${await keyFingerprint(publicKey)}`;
}

const authorKeyOf = (author: string): { authorKey: string } | Record<string, never> =>
  author.startsWith('@') && author.includes('~') ? { authorKey: author.slice(author.indexOf('~') + 1) } : {};

// A feed message is sealed under its author and the post it answers. A message with a photo or file is
// refused here, so its words are never sent plain.
export async function feedMessageText(
  initiativeId: string,
  text: string,
  opts: { author: string | null; replyToId?: string; withAttachment?: boolean },
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string }> {
  if (opts.withAttachment) throw new ApiError(400, 'sealed_text_not_allowed');
  return sealedFeedText(initiativeId, text, await bindingFor(opts.author, opts.replyToId), 'all', 'post');
}

// An edit of a plain post is sealed like a new message, except for a post with a photo or file, or a team
// meeting. Of those, only a post with a photo or file, in a build that takes them, may be edited plain.
export function sealsPlainEdit(post: { textSealed?: boolean; hasImage?: boolean; hasFile?: boolean; roomMeeting?: unknown }): boolean {
  return post.textSealed !== true && !post.hasImage && !post.hasFile && !post.roomMeeting;
}

export function plainEditAllowed(post: { hasImage?: boolean; hasFile?: boolean }): boolean {
  return MEDIA_UPLOADS_ENABLED && (post.hasImage === true || post.hasFile === true);
}

export function hasDuplicateOptions(options: string[]): boolean {
  return new Set(options.map((o) => o.trim().toLowerCase())).size !== options.length;
}

// A poll: its question and each option sealed for their purpose, each option in its own position, all
// naming one random identifier made here for the poll. Repeated options are refused here, since the server
// cannot see them.
export async function feedPollText(
  initiativeId: string,
  author: string | null,
  question: string,
  options: string[],
  channel: 'all' | 'verified' = 'all',
): Promise<{ questionSealed: string; optionsSealed: string[]; mentions: string[]; frankingTag: string; authorKey?: string }> {
  if (hasDuplicateOptions(options)) throw new ApiError(400, 'duplicate_options');
  refuseTooLong(question, TEXT_LIMITS.question);
  for (const option of options) refuseTooLong(option, TEXT_LIMITS.option);
  const poll = b64urlEncode(randomBytes(16));
  const binding = { ...(await bindingFor(author)), parent: poll };
  const keys = sealingKeys(initiativeId, channel);
  const asked = await sealMessage(keys, { initiativeId, purpose: 'poll-question', channel, binding }, question);
  const optionsSealed = await Promise.all(
    options.map((o, i) => sealText(keys, { initiativeId, purpose: 'poll-option', channel, binding: { ...binding, place: String(i) } }, o)),
  );
  return { questionSealed: asked.contentSealed, optionsSealed, mentions: asked.mentions, frankingTag: asked.frankingTag, ...authorKeyOf(binding.author) };
}

// The organizers' words for a strike, meeting or structure test record, sealed in the organizer's voice
// for that record's kind and outcome. An empty text is sent as it is, for the server to refuse.
export async function feedLeadWords(
  initiativeId: string,
  text: string,
  record: { kind: 'strike' | 'meeting' | 'test'; outcome: 'cancelled' | 'completed' },
  channel: 'all' | 'verified' = 'all',
): Promise<string | { contentSealed: string; mentions: string[]; frankingTag: string }> {
  if (!text) return text;
  refuseTooLong(text, TEXT_LIMITS.reason);
  const words = recordWords(record);
  return sealedFeedText(initiativeId, text, { ...(await bindingFor('organizer')), place: words.place }, channel, words.purpose);
}

// A strike's or meeting's details, sealed with the key of the event's channel and bound to its kind and
// time. An event shown only in the Verified chat is sealed with that chat's key.
export async function eventDetailsBody<K extends 'strike' | 'meeting'>(
  initiativeId: string,
  kind: K,
  details: string,
  event: { at: string; channel?: 'all' | 'verified' },
): Promise<EventDetailsBody<K>> {
  const { at, channel = 'all' } = event;
  const text = details.trim();
  if (!text) return {} as EventDetailsBody<K>;
  refuseTooLong(text, TEXT_LIMITS.details);
  const sealed = await sealText(sealingKeys(initiativeId, channel), { initiativeId, purpose: `${kind}-details`, channel, binding: { ...NO_BINDING, place: eventPlace(kind, at) }, maxChars: TEXT_LIMITS.details }, text);
  return { [`${kind}DetailsSealed`]: sealed } as EventDetailsBody<K>;
}

// A structure test's action, sealed the same way and bound to the test's date.
export async function testActionBody(
  initiativeId: string,
  action: string,
  test: { date: string; channel?: 'all' | 'verified' },
): Promise<{ action: string } | { actionSealed: string }> {
  const { date: at, channel = 'all' } = test;
  const text = action.trim();
  if (!text) return { action: text };
  refuseTooLong(text, TEXT_LIMITS.action);
  return { actionSealed: await sealText(sealingKeys(initiativeId, channel), { initiativeId, purpose: 'test-action', channel, binding: { ...NO_BINDING, place: eventPlace('test', at) } }, text) };
}

// A shift's note, sealed with the group key, or the Verified chat's key for a strike shown only there, and
// bound to when the shift runs.
export async function shiftNoteBody(
  initiativeId: string,
  scope: 'group' | 'verified',
  note: string,
  shift: { startsAt: string; endsAt: string },
): Promise<{ note?: string } | { noteSealed: string }> {
  const text = note.trim();
  if (!text) return {};
  refuseTooLong(text, TEXT_LIMITS.note);
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) throw new ApiError(409, SEALING_LOCKED);
  const channel = scope === 'verified' ? 'verified' : 'all';
  const keys = channel === 'all' ? held.keys : heldVerifiedKeys(initiativeId, held.subjectId);
  if (!keys || keys.size === 0) throw new ApiError(409, SEALING_LOCKED);
  return { noteSealed: await sealText(keys, { initiativeId, purpose: 'shift-note', channel, binding: { ...NO_BINDING, place: shiftPlace(shift.startsAt, shift.endsAt) } }, text) };
}

// A bookmark's name is always sealed: a private one to its maker's own key, and a shared one with its
// channel's key. Each is bound to its post.
export async function bookmarkNameText(
  initiativeId: string,
  name: string,
  opts: { postId: string; channel: TextChannel; scope: 'private' | 'global' },
): Promise<{ nameSealed: string }> {
  const text = name.trim();
  refuseTooLong(text, TEXT_LIMITS.bookmark);
  if (opts.scope === 'private') {
    const own = heldOwnPair(initiativeId);
    if (!own) throw new ApiError(409, SEALING_LOCKED);
    return { nameSealed: await sealOwnBookmarkName(text, own, initiativeId, opts.postId, opts.channel) };
  }
  return { nameSealed: await sealText(sealingKeys(initiativeId, opts.channel), { initiativeId, purpose: 'bookmark-name', channel: opts.channel, binding: { ...NO_BINDING, place: opts.postId } }, text) };
}

export async function sealedFeedText(
  initiativeId: string,
  text: string,
  binding: TextBinding,
  channel: TextChannel,
  purpose: PostWordsPurpose,
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string }> {
  refuseTooLong(text, TEXT_LIMITS.post);
  const keys = sealingKeys(initiativeId, channel);
  const author = await withOwnKey(binding.author);
  const sealed = await sealMessage(keys, { initiativeId, purpose, channel, binding: { ...binding, author } }, text);
  return { ...sealed, ...authorKeyOf(author) };
}

// The keys each channel is sealed with: the group key in the feed, the room key in the organizers' room
// and the Verified chat's key there. Without them nothing is sent, and no channel falls back to another's
// key.
export function sealingKeys(initiativeId: string, channel: TextChannel): ReadonlyMap<number, CryptoKey> {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) throw new ApiError(409, SEALING_LOCKED);
  const keys = channel === 'all'
    ? held.keys
    : channel === 'leads' ? heldRoomKeys(initiativeId, held.subjectId) : heldVerifiedKeys(initiativeId, held.subjectId);
  if (!keys || keys.size === 0) throw new ApiError(409, SEALING_LOCKED);
  return keys;
}

export async function verifiedMessageText(
  initiativeId: string,
  text: string,
  opts: { author: string | null; replyToId?: string },
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string }> {
  return sealedFeedText(initiativeId, text, await bindingFor(opts.author, opts.replyToId), 'verified', 'post');
}

export async function roomMessageText(
  initiativeId: string,
  text: string,
  opts: { author: string | null; replyToId?: string },
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string }> {
  return sealedFeedText(initiativeId, text, await bindingFor(opts.author, opts.replyToId), 'leads', 'post');
}

// A meeting of the organizing team: its note and its place, both sealed with the room key, the place bound
// to the meeting's time. A meeting with no place is refused here.
export async function roomMeetingBody(
  initiativeId: string,
  draft: { note: string; at: string; mode: 'in_person' | 'virtual'; where: string },
  author: string | null,
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string; meeting: { at: string; mode: 'in_person' | 'virtual'; whereSealed: string } }> {
  const meeting = { at: draft.at, mode: draft.mode };
  const where = draft.where.trim();
  if (!where) throw new ApiError(400, 'meeting_where_required');
  refuseTooLong(where, TEXT_LIMITS.where);
  const note = await sealedFeedText(initiativeId, draft.note.trim(), await bindingFor(author), 'leads', 'post');
  const binding = { ...NO_BINDING, place: meetingPlaceBinding(draft.at) };
  const whereSealed = await sealText(sealingKeys(initiativeId, 'leads'), { initiativeId, purpose: 'meeting-details', channel: 'leads', binding }, where);
  return { ...note, meeting: { ...meeting, whereSealed } };
}
