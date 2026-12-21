// How posts are stored and read. A post's text, poll, labels and details are stored encrypted with the
// group's content key, and text sealed in a member's browser is kept as sealed inside that. Every list of
// posts reads one channel: the feed, the organizers' room or the Verified chat.
import { createHash } from 'node:crypto';
import type { SealedName } from '../participants/username.js';
import type { Pool, PoolClient } from 'pg';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import { recordParticipation } from '../participation/repository.js';
import { DEFAULT_ORGANIZER_AVATAR, mutateUnlessInitiativeFrozen, readJoiningSettings } from '../initiatives/repository.js';
import { bumpMetricCounter } from '../metrics/counters.js';
import { UNDECRYPTABLE_USERNAME, pageUsernameDecrypter } from '../participants/username.js';
import { memoizeByCiphertext } from '../lib/memoizeByCiphertext.js';
import { runDetached } from '../secrets/requestDekCache.js';
import { extractMentionHandles, insertMentions, replaceMentions, resolveMentions } from './mentions.js';
import { notWithheld } from './visibility.js';
import type { ShiftFinalTotal } from '../strike/shifts.js';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';
import {
  answerColumns,
  answerFromRow,
  frozenRespondents,
  frozenResult,
  tallyPoll,
  totalsFrom,
  type FrozenPollResult,
  type PollAnswers,
  type StoredPollAnswer,
} from './pollAnswers.js';

type Queryable = Pool | PoolClient;

export type PostKeyManager = Pick<ApiKeyManager, 'wrapDek' | 'encryptBytes' | 'decryptBytes' | 'deriveDekSubkey'> &
  Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export type PostType = 'update' | 'poll';
export type PostAuthorType = 'organizer' | 'participant';
export const POST_LABELS = ['win', 'whyIn'] as const;
export type PostLabel = (typeof POST_LABELS)[number];
export type StrikeEvent = 'cancelled' | 'completed';
export type MeetingEvent = 'cancelled' | 'completed';
export type TestEvent = 'cancelled' | 'completed';
export interface RoomMeeting {
  at: string;
  mode: 'in_person' | 'virtual';
  where: string;
  whereSealed?: true;
  whereHistory?: true;
}

export interface DocumentRef {
  id: string;
  title: string;
  titleSealed?: true;
}

// A post's details, kept in one blob encrypted with the content key, which no query searches or sorts
// by: event markers, labels, the franking tag, the writer's key fingerprint, a poll's kind and result.
interface PostMeta {
  strikeEvent?: StrikeEvent | null;
  meetingEvent?: MeetingEvent | null;
  testEvent?: TestEvent | null;
  roomMeeting?: RoomMeeting | null;
  documentRef?: DocumentRef | null;
  notify?: boolean;
  automated?: boolean;
  organizerAgreed?: boolean;
  // Whether the author was one of the organizers when they wrote it. Read for reports only, and not sent
  // with the post.
  authorLead?: boolean;
  textSealed?: boolean;
  historySealed?: true;
  optionTags?: string[];
  frankingTag?: string;
  authorKey?: string;
  closesAt?: string | null;
  pollResult?: FrozenPollResult | null;
  pollAnswers?: Exclude<PollAnswers, 'one'> | null;
  maxChoices?: number | null;
  threshold?: number | null;
  managementResponse?: boolean;
  postLabel?: PostLabel | null;
  postLabelSealed?: string;
  finalTotals?: FinalTotals | null;
}

export interface FinalTotals {
  committed: number;
  checkedIn: number | null;
  tookPart: number | null;
  shifts?: ShiftFinalTotal[];
}

export type { SealedName };

export interface ReplyRef {
  id: string;
  authorType: PostAuthorType;
  authorName: SealedName | null;
  authorUsername: string | null;
  authorHandle: string | null;
  fromEarlierOrganizer: boolean;
  createdAt: Date;
}

export interface CreatePostParams {
  initiativeId: string;
  audience?: PostAudience;
  type: PostType;
  content: string | null;
  question: string | null;
  options: string[] | null;
  closesAt: Date | null;
  authorType: PostAuthorType;
  authorParticipantId: string | null;
  replyToPostId?: string | null;
  strikeEvent?: StrikeEvent | null;
  meetingEvent?: MeetingEvent | null;
  testEvent?: TestEvent | null;
  roomMeeting?: RoomMeeting | null;
  documentRef?: DocumentRef | null;
  actorParticipantId?: string | null;
  notify?: boolean;
  automated?: boolean;
  threshold?: number | null;
  pollAnswers?: PollAnswers;
  maxChoices?: number | null;
  managementResponse?: boolean;
  postLabel?: PostLabel | null;
  postLabelSealed?: string | null;
  finalTotals?: FinalTotals | null;
  authorLead?: boolean;
  textSealed?: boolean;
  mentionHandles?: string[];
  frankingTag?: string;
  authorKey?: string;
}

// A post's channel: the feed every member reads, the organizers' room, or the Verified chat, which the
// organizers and the members verified in person read.
export type PostAudience = 'all' | 'leads' | 'verified';

export interface Post {
  id: string;
  initiativeId: string;
  audience: PostAudience;
  type: PostType;
  content: string | null;
  question: string | null;
  options: string[] | null;
  closesAt: Date | null;
  createdAt: Date;
  authorType: PostAuthorType;
  authorParticipantId: string | null;
  authorUsername: string | null;
  authorHandle: string | null;
  authorIsCoOrganizer: boolean;
  fromEarlierOrganizer: boolean;
  organizerAgreed: boolean;
  hasImage: boolean;
  hasFile: boolean;
  fileName: string | null;
  authorAvatar: string;
  authorEmblem: string | null;
  frozenResult?: FrozenPollResult;
  pollAnswers: PollAnswers | null;
  maxChoices: number | null;
  strikeEvent: StrikeEvent | null;
  meetingEvent: MeetingEvent | null;
  testEvent: TestEvent | null;
  roomMeeting: RoomMeeting | null;
  documentRef: DocumentRef | null;
  notify: boolean;
  automated: boolean;
  threshold: number | null;
  managementResponse: boolean;
  postLabel: PostLabel | null;
  labelSealed?: string;
  finalTotals: FinalTotals | null;
  textSealed?: true;
  frankingTag?: string;
  authorKey?: string;
  historySealed?: true;
  optionTags?: string[];
  replyTo?: ReplyRef | null;
  replyCount: number;
  mentions: string[];
  mentionHandles: string[];
  mentionNames: SealedName[];
  authorName: SealedName | null;
  editedBy: SealedName | null;
  editedAt: string | null;
  editedByName: string | null;
}

interface PostRow {
  id: string;
  initiative_id: string;
  audience: PostAudience;
  type: PostType;
  content_enc: Buffer | null;
  question_enc: Buffer | null;
  content_dek_ref: string;
  options_enc: Buffer | null;
  meta_enc: Buffer | null;
  created_at: Date;
  author_type: PostAuthorType;
  author_participant_id: string | null;
  participant_username_enc: Buffer | null;
  participant_handle: string | null;
  participant_is_co_organizer: boolean | null;
  edited_at_enc: Buffer | null;
  editor_handle: string | null;
  editor_username_enc: Buffer | null;
  participant_emblem_enc: Buffer | null;
  participant_avatar_enc: Buffer | null;
  detail_meta_enc: Buffer | null;
  organizer_username_enc: Buffer | null;
  organizer_avatar_enc: Buffer | null;
  organizer_emblem_enc: Buffer | null;
  has_image: boolean;
  has_file: boolean;
  file_name_enc: Buffer | null;
  reply_to_post_id: string | null;
  parent_author_type: PostAuthorType | null;
  parent_participant_handle: string | null;
  parent_created_at: Date | null;
  parent_participant_username_enc: Buffer | null;
  parent_author_stamped: boolean | null;
  reply_count: number;
  mention_username_encs: Buffer[];
  mention_handles: string[];
  mention_username_sealed: Array<Buffer | null>;
  mention_username_hash_encs: Array<Buffer | null>;
  participant_username_sealed: Buffer | null;
  participant_username_hash_enc: Buffer | null;
  organizer_handle: string | null;
  organizer_username_sealed: Buffer | null;
  organizer_username_hash_enc: Buffer | null;
  parent_participant_username_sealed: Buffer | null;
  parent_participant_username_hash_enc: Buffer | null;
  editor_username_sealed: Buffer | null;
  editor_username_hash_enc: Buffer | null;
}

// What a post read returns: the encrypted text and details, the author's handle and encrypted name,
// avatar and emblem, the parent post's author and time, the reply count and the members it mentions. A
// withheld parent reads as none, and withheld replies are not counted.
const POST_SELECT = `p.id, p.initiative_id, p.audience, p.type, p.content_enc, p.question_enc, p.options_enc, p.meta_enc, p.created_at,
  p.author_type, p.author_participant_id, p.reply_to_post_id,
  init.content_dek_ref,
  init.detail_meta_enc,
  org.username_enc as organizer_username_enc,
  org.handle as organizer_handle,
  org.username_sealed as organizer_username_sealed,
  org.username_hash_enc as organizer_username_hash_enc,
  org.avatar_enc as organizer_avatar_enc,
  org.emblem_enc as organizer_emblem_enc,
  author.username_enc as participant_username_enc,
  author.handle as participant_handle,
  author.username_sealed as participant_username_sealed,
  author.username_hash_enc as participant_username_hash_enc,
  p.edited_at_enc,
  editor.handle as editor_handle,
  editor.username_enc as editor_username_enc,
  editor.username_sealed as editor_username_sealed,
  editor.username_hash_enc as editor_username_hash_enc,
  (author.co_organizer_state = 'accepted') as participant_is_co_organizer,
  author.emblem_enc as participant_emblem_enc,
  author.avatar_enc as participant_avatar_enc,
  parent.author_type as parent_author_type,
  parent_author.handle as parent_participant_handle,
  parent.created_at as parent_created_at,
  parent_author.username_enc as parent_participant_username_enc,
  parent_author.username_sealed as parent_participant_username_sealed,
  parent_author.username_hash_enc as parent_participant_username_hash_enc,
  (parent.author_participant_id is not null) as parent_author_stamped,
  exists(select 1 from post_images pi where pi.post_id = p.id) as has_image,
  exists(select 1 from post_files pf where pf.post_id = p.id) as has_file,
  (select pf.file_name_enc from post_files pf where pf.post_id = p.id) as file_name_enc,
  -- NOT WITHHELD, to match the thread it announces: GET /posts/:id/replies leaves a withheld reply
  -- out, so counting it would draw "2 replies" over one and tell every reader something was hidden.
  -- (No backticks in here: this is inside a template literal.)
  (select count(*)::int from posts child where child.reply_to_post_id = p.id and child.withheld_at is null) as reply_count,
  -- The handles this post names. Returned to EVERY reader, which discloses nothing: a mention only
  -- resolves for a handle already public in this channel, and the @name sits in the text they are
  -- about to read anyway. It is what lets the client highlight the name and know it was named,
  -- without a second request per post.
  (select coalesce(array_agg(mh.username_enc order by mh.handle), '{}')
     from post_mentions pm
     join participants mh on mh.id = pm.participant_id
    where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_username_encs,
  -- The same members, in the same order (step 3): their handles, so "this names me" is decided by handle, and each
  -- one's sealed name and hash.
  (select coalesce(array_agg(mh.handle order by mh.handle), '{}')
     from post_mentions pm join participants mh on mh.id = pm.participant_id
    where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_handles,
  (select coalesce(array_agg(mh.username_sealed order by mh.handle), '{}')
     from post_mentions pm join participants mh on mh.id = pm.participant_id
    where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_username_sealed,
  (select coalesce(array_agg(mh.username_hash_enc order by mh.handle), '{}')
     from post_mentions pm join participants mh on mh.id = pm.participant_id
    where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_username_hash_encs
  from posts p
  join initiatives init on init.id = p.initiative_id
  left join participants org on org.initiative_id = p.initiative_id and org.is_organizer
  left join participants author on author.id = p.author_participant_id
  -- A WITHHELD PARENT JOINS AS NO PARENT, so a reply to it reads exactly as a reply to a deleted post
  -- does (the FK nulls reply_to_post_id there). The reference row is a link to the parent and names
  -- its author and its moment, and a post under a copyright claim may not be opened, quoted or linked
  -- to (Terms 14). It comes back on its own if the post is restored.
  left join posts parent on parent.id = p.reply_to_post_id and parent.withheld_at is null
  left join participants parent_author on parent_author.id = parent.author_participant_id
  left join participants editor on editor.id = p.edited_by_participant_id`;

// On a read, a field that cannot be decrypted shows a placeholder rather than failing the whole page.
async function safeUnwrap(km: PostKeyManager, dekRef: string, enc: Buffer, fallback: string): Promise<string> {
  try {
    return await km.unwrapDek(dekRef, enc);
  } catch {
    return fallback;
  }
}

type BlobDecrypter = (enc: Buffer) => Promise<string | null>;

function pageBlobDecrypter(km: PostKeyManager, dekRef: string): BlobDecrypter {
  return memoizeByCiphertext((enc: Buffer) => km.unwrapDek(dekRef, enc).then(
    (value) => value,
    () => null,
  ));
}

async function safeUnwrapOptions(km: PostKeyManager, dekRef: string, enc: Buffer): Promise<string[]> {
  try {
    const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

async function safeUnwrapMeta(km: Pick<PostKeyManager, 'unwrapDek'>, dekRef: string, enc: Buffer | null): Promise<PostMeta> {
  if (!enc) return {};
  try {
    const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as PostMeta) : {};
  } catch {
    return {};
  }
}

// Writes that rewrite a post's encrypted fields decrypt strictly and stop on failure, so a field that
// could not be read is never saved back blank.
async function strictUnwrap(km: PostKeyManager, dekRef: string, enc: Buffer): Promise<string> {
  return km.unwrapDek(dekRef, enc);
}

async function strictUnwrapOptions(km: PostKeyManager, dekRef: string, enc: Buffer): Promise<string[]> {
  const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('poll options blob is not a JSON array');
  return parsed as string[];
}

async function strictUnwrapMeta(km: PostKeyManager, dekRef: string, enc: Buffer | null): Promise<PostMeta> {
  if (!enc) return {};
  const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
  if (!parsed || typeof parsed !== 'object') throw new Error('post meta blob is not a JSON object');
  return parsed as PostMeta;
}

// Builds a post for its readers. An edit names the editor only when it was not the author's own, a post
// by one of the organizers never reads as endorsed, and a post by an earlier organizer keeps their name.
async function toPost(
  row: PostRow,
  km: PostKeyManager,
  decryptName: (enc: Buffer | null) => Promise<string | null> = pageUsernameDecrypter(km, row.content_dek_ref),
  decryptBlob: BlobDecrypter = pageBlobDecrypter(km, row.content_dek_ref),
): Promise<Post> {
  const meta = await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
  const sealedName = async (handle: string | null, sealedEnc: Buffer | null, hashEnc: Buffer | null): Promise<SealedName | null> => {
    if (!handle || !sealedEnc || !hashEnc) return null;
    const [sealed, hash] = await Promise.all([decryptBlob(sealedEnc), decryptBlob(hashEnc)]);
    return sealed && hash ? { handle, sealed, hash } : null;
  };
  let authorUsername: string | null;
  let authorAvatar: string;
  let authorEmblem: string | null;
  if (row.author_type === 'participant') {
    authorUsername = await decryptName(row.participant_username_enc);
    authorAvatar = row.participant_avatar_enc
      ? ((await decryptBlob(row.participant_avatar_enc)) ?? DEFAULT_ORGANIZER_AVATAR)
      : DEFAULT_ORGANIZER_AVATAR;
    authorEmblem =
      row.participant_is_co_organizer && row.participant_emblem_enc
        ? await decryptBlob(row.participant_emblem_enc)
        : null;
    if (authorEmblem === '') authorEmblem = null;
  } else {
    const stampedAuthor = row.author_participant_id !== null;
    authorUsername = await decryptName(
      stampedAuthor ? row.participant_username_enc : row.organizer_username_enc,
    );
    const avatarEnc = stampedAuthor ? row.participant_avatar_enc : row.organizer_avatar_enc;
    authorAvatar = avatarEnc
      ? ((await decryptBlob(avatarEnc)) ?? DEFAULT_ORGANIZER_AVATAR)
      : DEFAULT_ORGANIZER_AVATAR;
    const emblemEnc = stampedAuthor ? row.participant_emblem_enc : row.organizer_emblem_enc;
    authorEmblem = emblemEnc ? await decryptBlob(emblemEnc) : null;
    if (authorEmblem === '') authorEmblem = null;
  }
  const replyTo: ReplyRef | null =
    row.reply_to_post_id != null && row.parent_author_type && row.parent_created_at
      ? {
          id: row.reply_to_post_id,
          authorType: row.parent_author_type,
          authorHandle: row.parent_author_type === 'participant' ? row.parent_participant_handle : null,
          fromEarlierOrganizer: row.parent_author_type === 'organizer' && row.parent_author_stamped === true,
          authorUsername:
            row.parent_author_type === 'participant' || row.parent_author_stamped === true
              ? await decryptName(row.parent_participant_username_enc)
              : await decryptName(row.organizer_username_enc),
          authorName:
            row.parent_author_type === 'participant' || row.parent_author_stamped === true
              ? await sealedName(row.parent_participant_handle, row.parent_participant_username_sealed, row.parent_participant_username_hash_enc)
              : await sealedName(row.organizer_handle, row.organizer_username_sealed, row.organizer_username_hash_enc),
          createdAt: row.parent_created_at,
        }
      : null;
  const collapsed = meta.pollResult ?? null;
  const contentText = row.content_enc === null ? null : await safeUnwrap(km, row.content_dek_ref, row.content_enc, '[content unavailable]');
  const questionText = collapsed
    ? contentText
    : row.question_enc === null
      ? null
      : await safeUnwrap(km, row.content_dek_ref, row.question_enc, '[content unavailable]');
  const optionValues = collapsed
    ? collapsed.options
    : row.options_enc === null
      ? null
      : await safeUnwrapOptions(km, row.content_dek_ref, row.options_enc);
  return {
    id: row.id,
    initiativeId: row.initiative_id,
    audience: row.audience,
    type: collapsed ? 'poll' : row.type,
    content: collapsed ? null : contentText,
    question: questionText,
    options: optionValues,
    frozenResult: collapsed ?? undefined,
    pollAnswers: collapsed || row.type === 'poll' ? (meta.pollAnswers ?? 'one') : null,
    maxChoices: meta.maxChoices ?? null,
    closesAt: meta.closesAt ? new Date(meta.closesAt) : null,
    createdAt: row.created_at,
    authorType: row.author_type,
    authorParticipantId: row.author_participant_id,
    authorUsername,
    authorHandle: row.author_type === 'participant' ? row.participant_handle : null,
    authorName:
      row.author_type === 'participant' || row.author_participant_id !== null
        ? await sealedName(row.participant_handle, row.participant_username_sealed, row.participant_username_hash_enc)
        : await sealedName(row.organizer_handle, row.organizer_username_sealed, row.organizer_username_hash_enc),
    editedAt: row.edited_at_enc ? ((await decryptName(row.edited_at_enc)) ?? null) : null,
    editedByName:
      row.edited_at_enc && row.editor_handle && row.editor_handle !== row.participant_handle
        ?
          ((await decryptName(row.editor_username_enc)) ?? row.editor_handle)
        : null,
    editedBy:
      row.edited_at_enc && row.editor_handle && row.editor_handle !== row.participant_handle
        ? await sealedName(row.editor_handle, row.editor_username_sealed, row.editor_username_hash_enc)
        : null,
    authorIsCoOrganizer: row.author_type === 'participant' && (row.participant_is_co_organizer ?? false),
    fromEarlierOrganizer: row.author_type === 'organizer' && row.author_participant_id !== null,
    organizerAgreed:
      (meta.organizerAgreed ?? false) &&
      !(row.author_type === 'organizer' || (row.participant_is_co_organizer ?? false)),
    hasImage: row.has_image,
    hasFile: row.has_file,
    fileName: row.file_name_enc ? await safeUnwrap(km, row.content_dek_ref, row.file_name_enc, '[file]') : null,
    authorAvatar,
    authorEmblem,
    strikeEvent: meta.strikeEvent ?? null,
    meetingEvent: meta.meetingEvent ?? null,
    testEvent: meta.testEvent ?? null,
    roomMeeting: meta.roomMeeting ?? null,
    documentRef: meta.documentRef ?? null,
    notify: meta.notify ?? false,
    automated: meta.automated ?? false,
    threshold: meta.threshold ?? null,
    managementResponse: meta.managementResponse ?? false,
    postLabel: meta.postLabel ?? null,
    ...(typeof meta.postLabelSealed === 'string' ? { labelSealed: meta.postLabelSealed } : {}),
    finalTotals: meta.finalTotals ?? null,
    ...(meta.textSealed ? { textSealed: true as const } : {}),
    ...(meta.textSealed && typeof meta.frankingTag === 'string' ? { frankingTag: meta.frankingTag } : {}),
    ...(meta.textSealed && typeof meta.authorKey === 'string' ? { authorKey: meta.authorKey } : {}),
    ...(meta.textSealed && meta.historySealed === true ? { historySealed: true as const } : {}),
    ...(meta.textSealed && meta.historySealed === true && Array.isArray(meta.optionTags) ? { optionTags: meta.optionTags } : {}),
    replyTo,
    replyCount: row.reply_count ?? 0,
    mentions: (
      await Promise.all((row.mention_username_encs ?? []).map((enc) => decryptName(enc).catch(() => null)))
    ).filter((n): n is string => n !== null && n !== UNDECRYPTABLE_USERNAME),
    mentionHandles: row.mention_handles ?? [],
    mentionNames: (
      await Promise.all((row.mention_handles ?? []).map((handle, i) =>
        sealedName(handle, row.mention_username_sealed?.[i] ?? null, row.mention_username_hash_encs?.[i] ?? null)))
    ).filter((n): n is SealedName => n !== null),
  };
}

export interface PostImage {
  mimeType: string;
  bytes: Buffer;
}

async function contentDekRefForPost(client: Queryable, postId: string): Promise<string> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from initiatives i join posts p on p.initiative_id = i.id where p.id = $1',
    [postId],
  );
  const ref = rows[0]?.content_dek_ref;
  if (!ref) throw new Error(`No content DEK ref for post ${postId}`);
  return ref;
}

// An attached image is stored with its type and time, all encrypted with the content key.
export async function storePostImage(
  client: Queryable,
  postId: string,
  mimeType: string,
  bytes: Buffer,
  km: PostKeyManager,
): Promise<void> {
  const dekRef = await contentDekRefForPost(client, postId);
  const bytesEnc = await km.encryptBytes(dekRef, bytes);
  const mimeTypeEnc = await km.wrapDek(dekRef, mimeType);
  const createdAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  await client.query('insert into post_images (post_id, mime_type_enc, bytes_enc, created_at_enc) values ($1, $2, $3, $4)', [
    postId,
    mimeTypeEnc,
    bytesEnc,
    createdAtEnc,
  ]);
}

export async function countPostImagesForInitiative(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `select count(*) as count
     from post_images pi join posts p on p.id = pi.post_id
     where p.initiative_id = $1`,
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function getPostImage(client: Queryable, postId: string, km: PostKeyManager): Promise<PostImage | null> {
  const { rows } = await client.query<{ mime_type_enc: Buffer | null; bytes_enc: Buffer | null; content_dek_ref: string }>(
    `select pi.mime_type_enc, pi.bytes_enc, i.content_dek_ref
     from post_images pi join posts p on p.id = pi.post_id join initiatives i on i.id = p.initiative_id
     where pi.post_id = $1`,
    [postId],
  );
  const row = rows[0];
  if (!row || row.bytes_enc === null) return null;
  const mimeType = row.mime_type_enc ? await safeUnwrap(km, row.content_dek_ref, row.mime_type_enc, 'application/octet-stream') : 'application/octet-stream';
  return { mimeType, bytes: await km.decryptBytes(row.content_dek_ref, row.bytes_enc) };
}

export interface PostFile {
  fileName: string;
  bytes: Buffer;
}

// An attached PDF is stored with its name, size and time, all encrypted with the content key.
export async function storePostFile(
  client: Queryable,
  postId: string,
  fileName: string,
  byteSize: number,
  bytes: Buffer,
  km: PostKeyManager,
): Promise<void> {
  const dekRef = await contentDekRefForPost(client, postId);
  const bytesEnc = await km.encryptBytes(dekRef, bytes);
  const fileNameEnc = await km.wrapDek(dekRef, fileName);
  const byteSizeEnc = await km.wrapDek(dekRef, String(byteSize));
  const createdAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  await client.query('insert into post_files (post_id, file_name_enc, byte_size_enc, bytes_enc, created_at_enc) values ($1, $2, $3, $4, $5)', [
    postId,
    fileNameEnc,
    byteSizeEnc,
    bytesEnc,
    createdAtEnc,
  ]);
}

export async function countPostFilesForInitiative(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `select count(*) as count
     from post_files pf join posts p on p.id = pf.post_id
     where p.initiative_id = $1`,
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function getPostFile(client: Queryable, postId: string, km: PostKeyManager): Promise<PostFile | null> {
  const { rows } = await client.query<{ file_name_enc: Buffer | null; bytes_enc: Buffer | null; content_dek_ref: string }>(
    `select pf.file_name_enc, pf.bytes_enc, i.content_dek_ref
     from post_files pf join posts p on p.id = pf.post_id join initiatives i on i.id = p.initiative_id
     where pf.post_id = $1`,
    [postId],
  );
  const row = rows[0];
  if (!row || row.bytes_enc === null) return null;
  const fileName = row.file_name_enc ? await safeUnwrap(km, row.content_dek_ref, row.file_name_enc, 'document.pdf') : 'document.pdf';
  return { fileName, bytes: await km.decryptBytes(row.content_dek_ref, row.bytes_enc) };
}

// For reports: whether the author was one of the organizers when writing, which co-organizer triggered
// an announcement, and who last edited the text, read together with the franking tag.
export async function getPostAttribution(
  client: Queryable,
  postId: string,
  km: Pick<PostKeyManager, 'unwrapDek'>,
): Promise<{
  authorLead: boolean | null;
  actorParticipantId: string | null;
  actorRecorded: boolean;
  edited: boolean;
  editedByParticipantId: string | null;
  frankingTag: string | null;
  authorKey: string | null;
}> {
  const { rows } = await client.query<{
    meta_enc: Buffer | null;
    actor_participant_id: string | null;
    actor_recorded: boolean;
    edited: boolean;
    edited_by_participant_id: string | null;
    content_dek_ref: string;
  }>(
    `select p.meta_enc, p.actor_participant_id, p.actor_recorded, p.edited_by_participant_id,
            p.edited_at_enc is not null as edited,
            i.content_dek_ref
       from posts p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [postId],
  );
  const row = rows[0];
  if (!row) {
    return { authorLead: null, actorParticipantId: null, actorRecorded: false, edited: false, editedByParticipantId: null, frankingTag: null, authorKey: null };
  }
  const meta = row.meta_enc ? await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc) : {};
  return {
    authorLead: meta.authorLead ?? null,
    actorParticipantId: row.actor_participant_id,
    actorRecorded: row.actor_recorded,
    edited: row.edited,
    editedByParticipantId: row.edited_by_participant_id,
    frankingTag: typeof meta.frankingTag === 'string' ? meta.frankingTag : null,
    authorKey: typeof meta.authorKey === 'string' ? meta.authorKey : null,
  };
}

export function isPollClosed(post: Post): boolean {
  return post.closesAt !== null && post.closesAt.getTime() <= Date.now();
}

// Stores a new post encrypted with the content key. A meeting of the organizing team is kept only on a
// room post. Mentions are found in the same transaction, from the text, or for sealed text from the name
// hashes its app sent. A new poll adds one to a platform-wide poll count.
export async function insertPost(client: Queryable, params: CreatePostParams, km: PostKeyManager): Promise<Post> {
  const dekRes = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [params.initiativeId],
  );
  const dekRef = dekRes.rows[0]?.content_dek_ref;
  if (!dekRef) throw new Error('Cannot insert post: initiative not found');
  const contentEnc = params.content === null ? null : await km.wrapDek(dekRef, params.content);
  const questionEnc = params.question === null ? null : await km.wrapDek(dekRef, params.question);
  const optionsEnc = params.options === null ? null : await km.wrapDek(dekRef, JSON.stringify(params.options));
  const meta: PostMeta = {
    strikeEvent: params.strikeEvent ?? null,
    meetingEvent: params.meetingEvent ?? null,
    testEvent: params.testEvent ?? null,
    roomMeeting: params.audience === 'leads' ? (params.roomMeeting ?? null) : null,
    documentRef: params.documentRef ?? null,
    notify: params.notify ?? false,
    automated: params.automated ?? false,
    organizerAgreed: false,
    closesAt: params.closesAt ? params.closesAt.toISOString() : null,
    authorLead: params.authorLead ?? params.authorType === 'organizer',
    threshold: params.type === 'poll' ? (params.threshold ?? null) : null,
    ...(params.type === 'poll' && params.pollAnswers && params.pollAnswers !== 'one' ? { pollAnswers: params.pollAnswers } : {}),
    ...(params.type === 'poll' && params.pollAnswers === 'several' ? { maxChoices: params.maxChoices ?? null } : {}),
    managementResponse: params.type === 'update' ? (params.managementResponse ?? false) : false,
    postLabel: params.type === 'update' ? (params.postLabel ?? null) : null,
    ...(params.type === 'update' && params.textSealed && params.postLabelSealed ? { postLabelSealed: params.postLabelSealed } : {}),
    finalTotals: params.finalTotals ?? null,
    ...(params.textSealed ? { textSealed: true } : {}),
    ...(params.textSealed && params.frankingTag ? { frankingTag: params.frankingTag } : {}),
    ...(params.textSealed && params.authorKey ? { authorKey: params.authorKey } : {}),
  };
  const metaEnc = await km.wrapDek(dekRef, JSON.stringify(meta));
  const { rows } = await client.query<{ id: string }>(
    `insert into posts (initiative_id, audience, type, content_enc, question_enc, options_enc, meta_enc, author_type, author_participant_id, actor_participant_id, actor_recorded, reply_to_post_id)
     values ($1, $11, $2, $3, $4, $5, $6, $7, $8, $9, $9::uuid is not null, $10)
     returning id`,
    [
      params.initiativeId,
      params.type,
      contentEnc,
      questionEnc,
      optionsEnc,
      metaEnc,
      params.authorType,
      params.authorParticipantId,
      params.actorParticipantId ?? null,
      params.replyToPostId ?? null,
      params.audience ?? 'all',
    ],
  );
  const id = rows[0]?.id;
  if (!id) {
    throw new Error('Failed to insert post');
  }
  if (params.type === 'poll') {
    await bumpMetricCounter(client, 'post_type', 'poll', 1);
  }
  const mentioned = await resolveMentions(client, km, {
    initiativeId: params.initiativeId,
    contentDekRef: dekRef,
    audience: params.audience ?? 'all',
    handles: params.textSealed ? (params.mentionHandles ?? []) : extractMentionHandles(params.content, params.question),
    sentAsHashes: params.textSealed === true,
    authorParticipantId: params.authorParticipantId ?? null,
    authorIsOrganizer: params.authorType === 'organizer',
  });
  await insertMentions(client, id, mentioned);
  const post = await findPostById(client, id, km, { includeWithheld: true });
  if (!post) {
    throw new Error('Failed to load inserted post');
  }
  return post;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A post withheld under a copyright notice is kept with everything attached, so it can be restored, and
// the reads members see leave it out.
export const NOT_WITHHELD = notWithheld('p');

// Withholding keeps the time a post was first withheld. Restoring clears it and any counter-notification
// mark, and a filed counter-notification is recorded on the post.
export async function withholdPost(client: Queryable, id: string): Promise<boolean> {
  const result = await client.query(
    'update posts set withheld_at = now() where id = $1 and withheld_at is null',
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function restoreWithheldPost(client: Queryable, id: string): Promise<{ audience: PostAudience; createdAt: Date } | null> {
  const { rows } = await client.query<{ audience: PostAudience; created_at: Date }>(
    `update posts set withheld_at = null, withheld_counter_notice_at = null where id = $1 and withheld_at is not null
     returning audience, created_at`,
    [id],
  );
  return rows[0] ? { audience: rows[0].audience, createdAt: rows[0].created_at } : null;
}

export async function markCounterNotice(client: Queryable, id: string): Promise<boolean> {
  const result = await client.query(
    'update posts set withheld_counter_notice_at = now() where id = $1 and withheld_at is not null and withheld_counter_notice_at is null',
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

// A withheld post is destroyed 30 days after it was withheld, unless a counter-notification was filed.
export const WITHHELD_POST_RETENTION_DAYS = 30;

// A withheld post's case record: its case reference, group and post, and when a counter-notification was
// filed or access restored. It is a row of its own, so it outlasts both the reports and the post.
export async function recordWithheldCase(
  client: Queryable,
  groupRef: string,
  initiativeId: string,
  postId: string,
): Promise<void> {
  await client.query(
    `insert into withheld_cases (post_ref, initiative_id, post_id)
     values ($1, $2, $3)
     on conflict (post_ref) do update
       set post_id = excluded.post_id, restored_at = null`,
    [groupRef, initiativeId, postId],
  );
}

export async function markCaseCounterNotice(client: Queryable, groupRef: string): Promise<void> {
  await client.query(
    'update withheld_cases set counter_notice_at = coalesce(counter_notice_at, now()) where post_ref = $1',
    [groupRef],
  );
}

export async function markCaseRestored(client: Queryable, groupRef: string): Promise<void> {
  await client.query('update withheld_cases set restored_at = now() where post_ref = $1', [groupRef]);
}

// Run by the closing process: destroys withheld posts past their 30 days, except in groups that are frozen
// or under a legal hold and posts with a counter-notification. It returns only a count, and that process
// can read nothing of a post but its ID and withholding times.
export async function purgeExpiredWithheldPosts(
  client: Queryable,
  retentionDays: number = WITHHELD_POST_RETENTION_DAYS,
): Promise<number> {
  const { rows } = await client.query<{ destroyed: number }>(
    'select cva_purge_expired_withheld_posts($1::int) as destroyed',
    [retentionDays],
  );
  return rows[0]?.destroyed ?? 0;
}

// Reads one post. Every caller must say whether a withheld post counts, and member reads leave it out.
export async function findPostById(
  client: Queryable,
  id: string,
  km: PostKeyManager,
  opts: { includeWithheld: boolean },
): Promise<Post | null> {
  if (!UUID_RE.test(id)) return null;
  const gate = opts.includeWithheld ? '' : `and ${NOT_WITHHELD}`;
  const { rows } = await client.query<PostRow>(`select ${POST_SELECT} where p.id = $1 ${gate}`, [id]);
  const row = rows[0];
  return row ? await toPost(row, km) : null;
}

export const MAX_REPLIES_PER_POST = 500;

export async function countRepliesToPost(client: Queryable, parentPostId: string): Promise<number> {
  if (!UUID_RE.test(parentPostId)) return 0;
  const { rows } = await client.query<{ count: string }>(
    'select count(*)::int as count from posts where reply_to_post_id = $1',
    [parentPostId],
  );
  return Number(rows[0]?.count ?? 0);
}

// A post's direct replies, oldest first, at most 500, with withheld replies left out.
export async function findRepliesToPost(client: Queryable, parentPostId: string, km: PostKeyManager): Promise<Post[]> {
  if (!UUID_RE.test(parentPostId)) return [];
  const { rows } = await client.query<PostRow>(
    `select ${POST_SELECT} where p.reply_to_post_id = $1 and ${NOT_WITHHELD} order by p.created_at asc, p.id asc limit ${MAX_REPLIES_PER_POST}`,
    [parentPostId],
  );
  return mapPostRows(rows, km);
}

function mapPostRows(rows: PostRow[], km: PostKeyManager): Promise<Post[]> {
  const first = rows[0];
  if (!first) return Promise.resolve([]);
  const decryptName = pageUsernameDecrypter(km, first.content_dek_ref);
  const decryptBlob = pageBlobDecrypter(km, first.content_dek_ref);
  return Promise.all(rows.map((row) => toPost(row, km, decryptName, decryptBlob)));
}

export interface ListPostsOptions {
  audience: PostAudience;
  limit: number;
  before?: { createdAt: Date; id: string };
  after?: { createdAt: Date; id: string };
}

function channelCursor(opts: Pick<ListPostsOptions, 'before' | 'after'>, params: unknown[]): { cursor: string; order: 'asc' | 'desc'; after: boolean } {
  let cursor = '';
  const before = opts.before && UUID_RE.test(opts.before.id) ? opts.before : undefined;
  const after = !before && opts.after && UUID_RE.test(opts.after.id) ? opts.after : undefined;
  if (before) {
    cursor = 'and (p.created_at < $4 or (p.created_at = $4 and p.id < $5))';
    params.push(before.createdAt, before.id);
  } else if (after) {
    cursor = 'and (p.created_at > $4 or (p.created_at = $4 and p.id > $5)) and p.id <> $5';
    params.push(after.createdAt, after.id);
  }
  const order = after ? 'asc' : 'desc';
  return { cursor, order, after: after !== undefined };
}

// A page of one channel's posts, newest first, never a withheld post. The channel has no default, so
// every caller names the one it reads.
export async function listPosts(client: Queryable, initiativeId: string, opts: ListPostsOptions, km: PostKeyManager): Promise<Post[]> {
  const params: unknown[] = [initiativeId, opts.limit, opts.audience];
  const { cursor, order, after } = channelCursor(opts, params);
  const { rows } = await client.query<PostRow>(
    `select ${POST_SELECT} where p.initiative_id = $1 and p.audience = $3 and ${NOT_WITHHELD} ${cursor}
     order by p.created_at ${order}, p.id ${order}
     limit $2`,
    params,
  );
  return mapPostRows(after ? rows.reverse() : rows, km);
}

// The ids of one channel's posts and when each was last edited, newest first like a page, never a withheld
// post. An app that lost its live connection compares them with the posts it holds.
export async function listPostHeads(
  client: Queryable,
  initiativeId: string,
  opts: ListPostsOptions,
  km: PostKeyManager,
): Promise<Array<{ id: string; createdAt: Date; editedAt: string | null }>> {
  const params: unknown[] = [initiativeId, opts.limit, opts.audience];
  const { cursor, order, after } = channelCursor(opts, params);
  const { rows } = await client.query<{ id: string; created_at: Date; edited_at_enc: Buffer | null; content_dek_ref: string }>(
    `select p.id, p.created_at, p.edited_at_enc, init.content_dek_ref
       from posts p join initiatives init on init.id = p.initiative_id
      where p.initiative_id = $1 and p.audience = $3 and ${NOT_WITHHELD} ${cursor}
      order by p.created_at ${order}, p.id ${order}
      limit $2`,
    params,
  );
  if (rows.length === 0) return [];
  const decryptName = pageUsernameDecrypter(km, rows[0]!.content_dek_ref);
  const ordered = after ? rows.reverse() : rows;
  return Promise.all(
    ordered.map(async (row) => ({
      id: row.id,
      createdAt: row.created_at,
      editedAt: row.edited_at_enc ? ((await decryptName(row.edited_at_enc)) ?? null) : null,
    })),
  );
}

export async function deletePost(client: Queryable, id: string): Promise<boolean> {
  const result = await client.query('delete from posts where id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}

// Deletes a post under the group's lock: refused while the group is frozen or under a legal hold, and
// when the caller has lost the right to delete it. A deletion record is written in the same transaction.
export async function deletePostUnlessFrozen(
  pool: Pool,
  id: string,
  stillAllowed?: (client: PoolClient) => Promise<boolean>,
  afterDelete?: (client: PoolClient) => Promise<void>,
): Promise<'deleted' | 'not_found' | 'frozen' | 'unauthorized'> {
  if (!UUID_RE.test(id)) return 'not_found';
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ frozen: boolean; legal_hold: boolean }>(
      `select i.frozen, i.legal_hold
       from posts p join initiatives i on i.id = p.initiative_id
       where p.id = $1
       for update of i`,
      [id],
    );
    const row = rows[0];
    if (!row) {
      await client.query('rollback');
      return 'not_found';
    }
    if (row.frozen || row.legal_hold) {
      await client.query('rollback');
      return 'frozen';
    }
    if (stillAllowed && !(await stillAllowed(client))) {
      await client.query('rollback');
      return 'unauthorized';
    }
    await client.query('delete from posts where id = $1', [id]);
    if (afterDelete) await afterDelete(client);
    await client.query('commit');
    return 'deleted';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function currentEditedAt(
  client: Queryable,
  postId: string,
  km: Pick<PostKeyManager, 'unwrapDek'>,
): Promise<{ readable: true; editedAt: string | null } | { readable: false }> {
  const { rows } = await client.query<{ edited_at_enc: Buffer | null; content_dek_ref: string }>(
    `select p.edited_at_enc, i.content_dek_ref
       from posts p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [postId],
  );
  const row = rows[0];
  if (!row) return { readable: false };
  if (!row.edited_at_enc) return { readable: true, editedAt: null };
  try {
    return { readable: true, editedAt: await km.unwrapDek(row.content_dek_ref, row.edited_at_enc) };
  } catch {
    return { readable: false };
  }
}

// Rewrites a post's text and records the edit time, encrypted, and the editing member. A sealed post's new
// text brings its own franking tag and key fingerprint, and the post's mentions are worked out again.
export async function updatePostContent(
  client: Queryable,
  id: string,
  content: string,
  km: PostKeyManager,
  editorParticipantId: string | null,
  sealed = false,
  sentHandles: string[] = [],
  frankingTag?: string,
  authorKey?: string,
): Promise<Post | null> {
  const dekRes = await client.query<{
    content_dek_ref: string;
    initiative_id: string;
    audience: PostAudience;
    author_participant_id: string | null;
    author_type: PostAuthorType;
    meta_enc: Buffer | null;
  }>(
    `select i.content_dek_ref, p.initiative_id, p.audience, p.author_participant_id, p.author_type, p.meta_enc
       from initiatives i join posts p on p.initiative_id = i.id where p.id = $1`,
    [id],
  );
  const dekRef = dekRes.rows[0]?.content_dek_ref;
  if (!dekRef) return null;
  const contentEnc = await km.wrapDek(dekRef, content);
  const editedAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  let metaEnc: Buffer | null = null;
  if (sealed) {
    const meta = await strictUnwrapMeta(km, dekRef, dekRes.rows[0]!.meta_enc);
    if (frankingTag) meta.frankingTag = frankingTag;
    else delete meta.frankingTag;
    if (authorKey) meta.authorKey = authorKey;
    else delete meta.authorKey;
    delete meta.historySealed;
    meta.textSealed = true;
    metaEnc = await km.wrapDek(dekRef, JSON.stringify(meta));
  }
  const result = await client.query(
    'update posts set content_enc = $2, edited_at_enc = $3, edited_by_participant_id = $4, meta_enc = coalesce($5, meta_enc) where id = $1',
    [id, contentEnc, editedAtEnc, editorParticipantId, metaEnc],
  );
  if ((result.rowCount ?? 0) === 0) {
    return null;
  }
  const row = dekRes.rows[0]!;
  await replaceMentions(
    client,
    id,
    await resolveMentions(client, km, {
      initiativeId: row.initiative_id,
      contentDekRef: dekRef,
      audience: row.audience,
      handles: sealed ? sentHandles : extractMentionHandles(content),
      sentAsHashes: Boolean(sealed),
      authorParticipantId: row.author_participant_id,
      authorIsOrganizer: row.author_type === 'organizer',
    }),
  );
  return findPostById(client, id, km, { includeWithheld: true });
}

// Posts written before sealed messages, for re-sealing by the app of the organizer or a co-organizer.
// Announcements the server wrote, withheld posts and posts with an attachment are left as they are.
export type HistoryPostKind = 'message' | 'poll' | 'closed-poll' | 'room-meeting';
export interface PlainPostForHistory {
  id: string;
  audience: PostAudience;
  authorType: PostAuthorType;
  authorHandle: string | null;
  authorKey: string | null;
  parentId: string | null;
  kind: HistoryPostKind;
  content: string | null;
  question: string | null;
  options: string[] | null;
  where: string | null;
  at: string | null;
  digest: string;
  createdAt: string;
}

export function historyDigest(texts: { content: string | null; question: string | null; options: string[] | null; where: string | null }): string {
  return createHash('sha256').update(JSON.stringify([texts.content, texts.question, texts.options, texts.where]), 'utf8').digest('base64url');
}

type HistoryRow = {
  id: string;
  created_at: Date;
  created_at_us: string;
  audience: PostAudience;
  type: PostType;
  author_type: PostAuthorType;
  reply_to_post_id: string | null;
  content_enc: Buffer | null;
  question_enc: Buffer | null;
  options_enc: Buffer | null;
  meta_enc: Buffer | null;
  withheld_at: Date | null;
  has_media: boolean;
  author_handle: string | null;
  author_public_key: string | null;
  content_dek_ref: string;
};
const HISTORY_COLUMNS = `p.id, p.created_at, p.audience, p.type, p.author_type, p.reply_to_post_id, p.content_enc, p.question_enc,
  p.options_enc, p.meta_enc, p.withheld_at, i.content_dek_ref, a.handle as author_handle, a.public_key as author_public_key,
  to_char(p.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_us,
  (exists(select 1 from post_images pi where pi.post_id = p.id) or exists(select 1 from post_files pf where pf.post_id = p.id)) as has_media`;

async function historyItem(
  row: HistoryRow,
  km: PostKeyManager,
  keyFingerprint: (publicKey: string) => string,
): Promise<{ item: PlainPostForHistory } | { waiting: true } | null> {
  try {
    return await historyItemOf(row, km, keyFingerprint);
  } catch {
    return null;
  }
}

async function historyItemOf(
  row: HistoryRow,
  km: PostKeyManager,
  keyFingerprint: (publicKey: string) => string,
): Promise<{ item: PlainPostForHistory } | { waiting: true } | null> {
  if (row.withheld_at !== null || row.has_media) return null;
  const meta = await strictUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
  if (meta.textSealed || meta.automated || meta.documentRef) return null;
  const dek = row.content_dek_ref;
  const closed = meta.pollResult ?? null;
  const content = row.content_enc ? await strictUnwrap(km, dek, row.content_enc) : null;
  const kind: HistoryPostKind = row.type === 'poll' ? 'poll' : closed ? 'closed-poll' : meta.roomMeeting ? 'room-meeting' : 'message';
  const texts =
    kind === 'poll'
      ? {
          content: null,
          question: row.question_enc ? await strictUnwrap(km, dek, row.question_enc) : '',
          options: row.options_enc ? await strictUnwrapOptions(km, dek, row.options_enc) : [],
          where: null,
        }
      : kind === 'closed-poll'
        ? { content: null, question: content ?? '', options: [...closed!.options], where: null }
        : { content: content ?? '', question: null, options: null, where: kind === 'room-meeting' ? meta.roomMeeting!.where : null };
  if ((texts.content === '' && kind !== 'room-meeting') || texts.question === '') return null;
  return {
    item: {
      id: row.id,
      audience: row.audience,
      authorType: row.author_type,
      authorHandle: row.author_type === 'participant' ? row.author_handle : null,
      authorKey: row.author_type === 'participant' && row.author_public_key ? keyFingerprint(row.author_public_key) : null,
      parentId: row.reply_to_post_id,
      kind,
      ...texts,
      at: kind === 'room-meeting' ? meta.roomMeeting!.at : null,
      digest: historyDigest(texts),
      createdAt: row.created_at.toISOString(),
    },
  };
}

export async function plainPostsForHistory(
  db: Queryable,
  initiativeId: string,
  km: PostKeyManager,
  keyFingerprint: (publicKey: string) => string,
  opts: { after: { createdAt: string; id: string } | null; limit: number; scan: number; before?: string | null },
): Promise<{ items: PlainPostForHistory[]; waiting: number; next: { createdAt: string; id: string } | null }> {
  const params: unknown[] = [initiativeId, opts.scan];
  let keyset = '';
  if (opts.after) {
    keyset = 'and (p.created_at > $3::timestamptz or (p.created_at = $3::timestamptz and p.id > $4))';
    params.push(opts.after.createdAt, opts.after.id);
  }
  if (opts.before) {
    params.push(opts.before);
    keyset += ` and p.created_at < $${params.length}::timestamptz`;
  }
  const { rows } = await db.query<HistoryRow>(
    `select ${HISTORY_COLUMNS}
       from posts p join initiatives i on i.id = p.initiative_id left join participants a on a.id = p.author_participant_id
      where p.initiative_id = $1 ${keyset}
      order by p.created_at, p.id
      limit $2`,
    params,
  );
  const items: PlainPostForHistory[] = [];
  let waiting = 0;
  let last: HistoryRow | null = null;
  let full = false;
  for (const row of rows) {
    last = row;
    const found = await historyItem(row, km, keyFingerprint);
    if (found && 'waiting' in found) waiting += 1;
    else if (found) items.push(found.item);
    if (items.length >= opts.limit) {
      full = true;
      break;
    }
  }
  const next = last && (full || rows.length === opts.scan) ? { createdAt: last.created_at_us, id: last.id } : null;
  return { items, waiting, next };
}

export async function plainPostForHistory(
  client: PoolClient,
  initiativeId: string,
  postId: string,
  km: PostKeyManager,
  keyFingerprint: (publicKey: string) => string,
): Promise<{ item: PlainPostForHistory } | { waiting: true } | null> {
  const { rows } = await client.query<HistoryRow>(
    `select ${HISTORY_COLUMNS}
       from posts p join initiatives i on i.id = p.initiative_id left join participants a on a.id = p.author_participant_id
      where p.id = $1 and p.initiative_id = $2
        for update of p`,
    [postId, initiativeId],
  );
  return rows[0] ? historyItem(rows[0], km, keyFingerprint) : null;
}

export async function isPostTextSealed(client: Queryable, postId: string, km: PostKeyManager): Promise<boolean | null> {
  const { rows } = await client.query<{ content_dek_ref: string; meta_enc: Buffer | null }>(
    'select i.content_dek_ref, p.meta_enc from posts p join initiatives i on i.id = p.initiative_id where p.id = $1',
    [postId],
  );
  if (!rows[0]) return null;
  return (await strictUnwrapMeta(km, rows[0].content_dek_ref, rows[0].meta_enc)).textSealed === true;
}

export interface PlainHistoryLabel {
  postId: string;
  label: 'management' | PostLabel;
  parentId: string | null;
  createdAt: Date;
}

export type OwnLabelViewer = { role: 'organizer' | 'participant'; subjectId: string };

function plainHistoryLabel(meta: PostMeta): 'management' | PostLabel | null {
  if (!meta.textSealed || !meta.historySealed || typeof meta.postLabelSealed === 'string') return null;
  if (meta.managementResponse) return 'management';
  return meta.postLabel === 'win' || meta.postLabel === 'whyIn' ? meta.postLabel : null;
}

// A writer's own feed messages whose words were re-sealed but whose label is still plain, for their own
// app to seal. Storing the sealed label removes the plain one, and is not an edit.
export async function ownPlainHistoryLabels(
  db: Queryable,
  initiativeId: string,
  viewer: OwnLabelViewer,
  km: PostKeyManager,
  opts: { lock?: boolean; limit?: number } = {},
): Promise<PlainHistoryLabel[]> {
  const mine = viewer.role === 'organizer' ? "p.author_type = 'organizer'" : "p.author_type = 'participant' and p.author_participant_id = $2";
  const params: unknown[] = viewer.role === 'organizer' ? [initiativeId] : [initiativeId, viewer.subjectId];
  params.push(opts.limit ?? 1000);
  const { rows } = await db.query<{ id: string; created_at: Date; reply_to_post_id: string | null; meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.id, p.created_at, p.reply_to_post_id, p.meta_enc, i.content_dek_ref
       from posts p join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.type = 'update' and p.audience = 'all' and ${mine}
      order by p.created_at, p.id
      limit $${params.length}${opts.lock ? ' for update of p' : ''}`,
    params,
  );
  const out: PlainHistoryLabel[] = [];
  for (const r of rows) {
    let meta: PostMeta;
    try {
      meta = await strictUnwrapMeta(km, r.content_dek_ref, r.meta_enc);
    } catch {
      continue;
    }
    const label = plainHistoryLabel(meta);
    if (label) out.push({ postId: r.id, label, parentId: r.reply_to_post_id, createdAt: r.created_at });
  }
  return out;
}

export async function sealHistoryLabel(client: PoolClient, postId: string, km: PostKeyManager, sealed: string): Promise<void> {
  const { rows } = await client.query<{ content_dek_ref: string; meta_enc: Buffer | null }>(
    'select i.content_dek_ref, p.meta_enc from posts p join initiatives i on i.id = p.initiative_id where p.id = $1',
    [postId],
  );
  const dek = rows[0]!.content_dek_ref;
  const meta = await strictUnwrapMeta(km, dek, rows[0]!.meta_enc);
  meta.postLabelSealed = sealed;
  meta.managementResponse = false;
  meta.postLabel = null;
  await client.query('update posts set meta_enc = $2 where id = $1', [postId, await km.wrapDek(dek, JSON.stringify(meta))]);
}

// Replaces a plain post's texts with their sealed forms in one write, with the history mark, the franking
// tag and the writer's key fingerprint. It is not an edit, so no edit time is written.
export async function sealPostForHistory(
  client: PoolClient,
  postId: string,
  km: PostKeyManager,
  sealed: { kind: HistoryPostKind; content?: string; question?: string; options?: string[]; optionTags?: string[]; where?: string; frankingTag: string; authorKey: string | null },
): Promise<void> {
  const { rows } = await client.query<{ content_dek_ref: string; meta_enc: Buffer | null }>(
    'select i.content_dek_ref, p.meta_enc from posts p join initiatives i on i.id = p.initiative_id where p.id = $1',
    [postId],
  );
  const dek = rows[0]!.content_dek_ref;
  const meta = await strictUnwrapMeta(km, dek, rows[0]!.meta_enc);
  meta.textSealed = true;
  meta.historySealed = true;
  meta.frankingTag = sealed.frankingTag;
  if (sealed.optionTags) meta.optionTags = sealed.optionTags;
  if (sealed.authorKey) meta.authorKey = sealed.authorKey;
  else delete meta.authorKey;
  if (sealed.kind === 'closed-poll') meta.pollResult = { ...meta.pollResult!, options: sealed.options! };
  if (sealed.kind === 'room-meeting') meta.roomMeeting = { ...meta.roomMeeting!, where: sealed.where!, whereSealed: true, whereHistory: true };
  const metaEnc = await km.wrapDek(dek, JSON.stringify(meta));
  if (sealed.kind === 'poll') {
    await client.query('update posts set question_enc = $2, options_enc = $3, meta_enc = $4 where id = $1', [
      postId,
      await km.wrapDek(dek, sealed.question!),
      await km.wrapDek(dek, JSON.stringify(sealed.options!)),
      metaEnc,
    ]);
  } else {
    const text = sealed.kind === 'closed-poll' ? sealed.question! : sealed.content!;
    await client.query('update posts set content_enc = $2, meta_enc = $3 where id = $1', [postId, await km.wrapDek(dek, text), metaEnc]);
  }
}

// An agreement row holds the post, the member's keyed fingerprint for that post and the time, the time
// encrypted. Agreeing twice counts once.
export async function addAgreement(
  client: Queryable,
  postId: string,
  participantId: string,
  km: Pick<PostKeyManager, 'wrapDek'> & AnswerKeyManager,
): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  const createdAtEnc = await km.wrapDek(await contentDekRefForPost(client, postId), new Date().toISOString());
  await client.query(
    `insert into post_agreements (post_id, member_link, created_at_enc) values ($1, $2, $3)
     on conflict (post_id, member_link) do nothing`,
    [postId, seatLink(seat, 'agreement', postId), createdAtEnc],
  );
}

export async function removeAgreement(client: Queryable, postId: string, participantId: string, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  await client.query('delete from post_agreements where post_id = $1 and member_link = $2', [postId, seatLink(seat, 'agreement', postId)]);
}

// The organizers' endorsement of a post is a flag inside its encrypted details.
export async function setOrganizerAgreed(client: Queryable, postId: string, agreed: boolean, km: PostKeyManager): Promise<void> {
  const { rows } = await client.query<{ meta_enc: Buffer | null; content_dek_ref: string }>(
    'select p.meta_enc, i.content_dek_ref from posts p join initiatives i on i.id = p.initiative_id where p.id = $1',
    [postId],
  );
  const row = rows[0];
  if (!row) return;
  const meta = await strictUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
  meta.organizerAgreed = agreed;
  const metaEnc = await km.wrapDek(row.content_dek_ref, JSON.stringify(meta));
  await client.query('update posts set meta_enc = $2 where id = $1', [postId, metaEnc]);
}

// Clears the endorsement from every post by one member, when they become or stop being a co-organizer.
// Each post is rewritten under the group's lock, and the work stops at a freeze or legal hold.
export async function clearEndorsementsByAuthor(
  pool: Pool,
  participantId: string,
  km: PostKeyManager,
): Promise<string[]> {
  const { rows } = await pool.query<{ id: string; initiative_id: string; meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.id, p.initiative_id, p.meta_enc, i.content_dek_ref
       from posts p join initiatives i on i.id = p.initiative_id
      where p.author_participant_id = $1`,
    [participantId],
  );
  const cleared: string[] = [];
  for (const row of rows) {
    if (!(await strictUnwrapMeta(km, row.content_dek_ref, row.meta_enc)).organizerAgreed) continue;
    const written = await mutateUnlessInitiativeFrozen(pool, row.initiative_id, async (client) => {
      const { rows: fresh } = await client.query<{ meta_enc: Buffer | null }>(
        'select meta_enc from posts where id = $1',
        [row.id],
      );
      const current = fresh[0];
      if (!current) return false as const;
      const meta = await strictUnwrapMeta(km, row.content_dek_ref, current.meta_enc);
      if (!meta.organizerAgreed) return false as const;
      meta.organizerAgreed = false;
      const metaEnc = await km.wrapDek(row.content_dek_ref, JSON.stringify(meta));
      await client.query('update posts set meta_enc = $2 where id = $1', [row.id, metaEnc]);
      return true as const;
    });
    if (written === 'frozen') break;
    if (written) cleared.push(row.id);
  }
  return cleared;
}

// Agreements are read as counts per post, or as which of a page's posts one given member agreed to.
export async function countAgreements(client: Queryable, postId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    'select count(*) as count from post_agreements where post_id = $1',
    [postId],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function agreeCountsForPosts(client: Queryable, postIds: string[]): Promise<Map<string, number>> {
  if (postIds.length === 0) return new Map();
  const { rows } = await client.query<{ post_id: string; count: string }>(
    'select post_id, count(*) as count from post_agreements where post_id = any($1::uuid[]) group by post_id',
    [postIds],
  );
  return new Map(rows.map((row) => [row.post_id, Number(row.count)]));
}

export async function agreeCountsForInitiative(client: Queryable, initiativeId: string): Promise<Map<string, number>> {
  const { rows } = await client.query<{ post_id: string; count: string }>(
    `select a.post_id, count(*) as count
     from post_agreements a join posts p on p.id = a.post_id
     where p.initiative_id = $1
     group by a.post_id`,
    [initiativeId],
  );
  return new Map(rows.map((row) => [row.post_id, Number(row.count)]));
}

export async function agreedPostIdsForParticipant(
  client: Queryable,
  km: AnswerKeyManager,
  postIds: string[],
  participantId: string,
): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return new Set();
  const { rows } = await client.query<{ post_id: string }>(
    `select post_id from post_agreements
      where post_id = any($1::uuid[]) and member_link = any($2::text[])`,
    [postIds, postIds.map((postId) => seatLink(seat, 'agreement', postId))],
  );
  return new Set(rows.map((row) => row.post_id));
}

// One member's own answers to a set of polls. A member's answer is one row per poll, replaced when they
// vote again.
export async function ownPollAnswersForPosts(
  client: Queryable,
  pollIds: string[],
  participantId: string,
  km: AnswerKeyManager,
): Promise<Map<string, StoredPollAnswer>> {
  if (pollIds.length === 0) return new Map();
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return new Map();
  const { rows } = await client.query<{ poll_id: string; option_index: number | null; choices: number[] | null; ratings: number[] | null }>(
    `select poll_id, option_index, choices, ratings from poll_responses
     where poll_id = any($1::uuid[]) and member_link = any($2::text[])`,
    [pollIds, pollIds.map((pollId) => seatLink(seat, 'poll', pollId))],
  );
  const own = new Map<string, StoredPollAnswer>();
  for (const row of rows) {
    const answer = answerFromRow(row);
    if (answer) own.set(row.poll_id, answer);
  }
  return own;
}

export interface OwnPollRow {
  answer: StoredPollAnswer;
  respondedAt: Date;
  confirmed: boolean;
}

export async function ownPollRowsForPosts(
  client: Queryable,
  pollIds: string[],
  participantId: string,
  km: AnswerKeyManager,
): Promise<Map<string, OwnPollRow>> {
  if (pollIds.length === 0) return new Map();
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return new Map();
  const { rows } = await client.query<{
    poll_id: string;
    option_index: number | null;
    choices: number[] | null;
    ratings: number[] | null;
    responded_at: Date;
    confirmed: boolean;
  }>(
    `select poll_id, option_index, choices, ratings, responded_at, confirmed from poll_responses
     where poll_id = any($1::uuid[]) and member_link = any($2::text[])`,
    [pollIds, pollIds.map((pollId) => seatLink(seat, 'poll', pollId))],
  );
  const own = new Map<string, OwnPollRow>();
  for (const row of rows) {
    const answer = answerFromRow(row);
    if (answer) own.set(row.poll_id, { answer, respondedAt: row.responded_at, confirmed: row.confirmed });
  }
  return own;
}

export async function upsertPollResponse(
  client: Queryable,
  params: { pollId: string; participantId: string; answer: StoredPollAnswer },
  km: AnswerKeyManager,
): Promise<void> {
  const columns = answerColumns(params.answer);
  const seat = await answerSeat(client, km, params.participantId);
  if (!seat) return;
  await client.query(
    `insert into poll_responses (poll_id, member_link, confirmed, option_index, choices, ratings)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (poll_id, member_link)
     do update set option_index = excluded.option_index, choices = excluded.choices, ratings = excluded.ratings`,
    [params.pollId, seatLink(seat, 'poll', params.pollId), seat.confirmed, columns.option_index, columns.choices, columns.ratings],
  );
}

// Records a vote under the group's lock. Refused once the poll's time has passed, and while the group is
// frozen, under a legal hold or closing.
export async function castPollVote(
  pool: Pool,
  params: { pollId: string; participantId: string; answer: StoredPollAnswer },
  km: PostKeyManager,
): Promise<'ok' | 'not_poll' | 'closed' | 'frozen'> {
  if (!UUID_RE.test(params.pollId)) return 'not_poll';
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: initiativeRows } = await client.query<{
      content_dek_ref: string;
      frozen: boolean;
      legal_hold: boolean;
      close_requested_at: Date | null;
      status: string;
    }>(
      `select i.content_dek_ref, i.frozen, i.legal_hold, i.close_requested_at, i.status
         from initiatives i
        where i.id = (select initiative_id from posts where id = $1)
          for update`,
      [params.pollId],
    );
    const initiative = initiativeRows[0];
    if (!initiative) {
      await client.query('rollback');
      return 'not_poll';
    }
    const { rows } = await client.query<{ meta_enc: Buffer | null }>(
      `select meta_enc from posts where id = $1 and type = 'poll' for update`,
      [params.pollId],
    );
    const post = rows[0];
    if (!post) {
      await client.query('rollback');
      return 'not_poll';
    }
    const row = { ...post, ...initiative };
    if (row.frozen || row.legal_hold || row.close_requested_at !== null || row.status === 'closing') {
      await client.query('rollback');
      return 'frozen';
    }
    const meta = await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
    if (meta.closesAt && new Date(meta.closesAt).getTime() <= Date.now()) {
      await client.query('rollback');
      return 'closed';
    }
    await upsertPollResponse(client, params, km);
    await client.query('commit');
    return 'ok';
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// Closes a poll for good, in one transaction: the question and totals are kept, encrypted with the content
// key, every member's answer is deleted, and the number who answered joins the channel's participation
// history (never the room's). Nothing happens while the group is frozen or under a legal hold.
export function collapsePoll(pool: Pool, postId: string, km: PostKeyManager): Promise<void> {
  return runDetached(() => collapsePollUncached(pool, postId, km));
}

async function collapsePollUncached(pool: Pool, postId: string, km: PostKeyManager): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: initiativeRows } = await client.query<{ id: string; content_dek_ref: string; frozen: boolean; legal_hold: boolean }>(
      `select i.id, i.content_dek_ref, i.frozen, i.legal_hold
         from initiatives i
        where i.id = (select initiative_id from posts where id = $1)
          for update`,
      [postId],
    );
    const initiative = initiativeRows[0];
    if (!initiative) {
      await client.query('rollback');
      return;
    }
    const { rows } = await client.query<{ question_enc: Buffer | null; options_enc: Buffer | null; meta_enc: Buffer | null; audience: PostAudience }>(
      `select question_enc, options_enc, meta_enc, audience from posts where id = $1 and type = 'poll' for update`,
      [postId],
    );
    const post = rows[0];
    if (!post) {
      await client.query('rollback');
      return;
    }
    const row = { ...post, ...initiative };
    if (row.frozen || row.legal_hold) {
      await client.query('rollback');
      return;
    }
    const dek = row.content_dek_ref;
    const [question, options, rawTally, split] = await Promise.all([
      row.question_enc ? strictUnwrap(km, dek, row.question_enc) : Promise.resolve(''),
      row.options_enc ? strictUnwrapOptions(km, dek, row.options_enc) : Promise.resolve<string[]>([]),
      tallyPoll(client, postId, null),
      countsSplitAtClose(client, initiative.id, km),
    ]);
    const meta = await strictUnwrapMeta(km, dek, row.meta_enc);
    const totals = totalsFrom(rawTally, options.length, meta.pollAnswers ?? 'one');
    meta.pollResult = frozenResult(options, totals, split);
    const [contentEnc, metaEnc] = await Promise.all([km.wrapDek(dek, question), km.wrapDek(dek, JSON.stringify(meta))]);
    await client.query(
      `update posts set content_enc = $2, meta_enc = $3, question_enc = null, options_enc = null, type = 'update'
       where id = $1 and type = 'poll'`,
      [postId, contentEnc, metaEnc],
    );
    await client.query('delete from poll_responses where poll_id = $1', [postId]);
    if (post.audience !== 'leads') {
      await recordParticipation(
        client,
        km,
        initiative.id,
        { kind: 'poll', outcome: 'closed', endedAt: meta.closesAt ?? new Date().toISOString(), count: frozenRespondents(meta.pollResult), secondCount: null },
        post.audience === 'verified' ? 'verified' : 'all',
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function countsSplitAtClose(client: Queryable, initiativeId: string, km: PostKeyManager): Promise<boolean> {
  if ((await readJoiningSettings(client, initiativeId, km))?.codeIsEnough === true) return true;
  const { rows } = await client.query<{ unconfirmed: boolean }>(
    'select exists (select 1 from participants where initiative_id = $1 and not confirmed) as unconfirmed',
    [initiativeId],
  );
  return rows[0]?.unconfirmed === true;
}

// Opening the feed or the Data tab also closes for good any poll there whose time has passed.
export async function collapseClosedPolls(pool: Pool, postIds: string[], km: PostKeyManager): Promise<void> {
  for (const id of postIds) {
    await collapsePoll(pool, id, km);
  }
}

export async function collapseClosedPollsForInitiative(pool: Pool, initiativeId: string, km: PostKeyManager): Promise<void> {
  const { rows } = await pool.query<{ id: string; meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.id, p.meta_enc, i.content_dek_ref
     from posts p join initiatives i on i.id = p.initiative_id
     where p.initiative_id = $1 and p.type = 'poll' and not i.frozen and not i.legal_hold`,
    [initiativeId],
  );
  const now = Date.now();
  const closed: string[] = [];
  for (const row of rows) {
    const meta = await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
    if (meta.closesAt && new Date(meta.closesAt).getTime() <= now) closed.push(row.id);
  }
  await collapseClosedPolls(pool, closed, km);
}

// The scheduled job closes a poll for good only once its close time, read again from its details, has
// passed. An earlier run waits for the time remaining.
export async function collapsePollIfDue(
  pool: Pool,
  postId: string,
  km: PostKeyManager,
): Promise<'collapsed' | 'skipped' | { retryInMs: number }> {
  const { rows } = await pool.query<{ meta_enc: Buffer | null; content_dek_ref: string }>(
    `select p.meta_enc, i.content_dek_ref
     from posts p join initiatives i on i.id = p.initiative_id
     where p.id = $1 and p.type = 'poll'`,
    [postId],
  );
  const row = rows[0];
  if (!row) return 'skipped';
  const meta = await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
  const closesAtMs = meta.closesAt ? new Date(meta.closesAt).getTime() : null;
  if (closesAtMs === null) return 'skipped';
  const remaining = closesAtMs - Date.now();
  if (remaining > 0) return { retryInMs: remaining };
  await collapsePoll(pool, postId, km);
  return 'collapsed';
}

const POLL_SWEEP_BATCH = 200;

type PollSweepRow = { id: string; created_at: Date; meta_enc: Buffer | null; content_dek_ref: string };

async function livePollBatch(pool: Pool, cursor: { createdAt: Date; id: string } | null): Promise<PollSweepRow[]> {
  const { rows } = await pool.query<PollSweepRow>(
    `select p.id, p.created_at, p.meta_enc, i.content_dek_ref
     from posts p join initiatives i on i.id = p.initiative_id
     where p.type = 'poll' and not i.frozen and not i.legal_hold
       ${cursor ? 'and (p.created_at > $2 or (p.created_at = $2 and p.id > $3))' : ''}
     order by p.created_at asc, p.id asc
     limit $1`,
    cursor ? [POLL_SWEEP_BATCH, cursor.createdAt, cursor.id] : [POLL_SWEEP_BATCH],
  );
  return rows;
}

// A timed sweep across all groups, 200 polls at a time, closes for good every poll whose time has passed,
// so answers are deleted even in a group nobody opens again. Frozen and held groups are skipped.
export async function collapseAllClosedPolls(pool: Pool, km: PostKeyManager): Promise<number> {
  let collapsedTotal = 0;
  let after: { createdAt: Date; id: string } | null = null;
  for (;;) {
    const rows = await livePollBatch(pool, after);
    if (rows.length === 0) return collapsedTotal;
    const now = Date.now();
    const closed: string[] = [];
    for (const row of rows) {
      const meta = await safeUnwrapMeta(km, row.content_dek_ref, row.meta_enc);
      if (meta.closesAt && new Date(meta.closesAt).getTime() <= now) closed.push(row.id);
    }
    await collapseClosedPolls(pool, closed, km);
    collapsedTotal += closed.length;
    if (rows.length < POLL_SWEEP_BATCH) return collapsedTotal;
    const last = rows[rows.length - 1]!;
    after = { createdAt: last.created_at, id: last.id };
  }
}

