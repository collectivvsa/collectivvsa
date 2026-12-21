// Routes for posts in the feed, the organizers' room and the Verified chat: writing, reading, replies,
// agreeing, endorsing, voting, editing, deleting and muting. A route on one post checks that the caller
// may read that post's channel, and every write is rate limited per account.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isPublishingBlocked, memberParticipantId, type MemberAuth } from '../auth/memberSeat.js';
import { readJoiningSettings } from '../initiatives/repository.js';
import { countsAreSplit, pollSnapshot, snapshotMark } from '../vouch/counts.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import { roomAnswersForPosts, setRoomAnswer, wireRoomMeeting, type RoomAnswer } from './roomMeetings.js';
import { MEETING_DAYS_AHEAD, MEETING_WHERE_MAX } from '../noShortcuts/routes.js';
import { contentDekRef, type Queryable } from '../noShortcuts/common.js';
import { DAY_MS } from '../vouch/epoch.js';
import { organizerCredentialStillLive } from '../auth/organizerCredentials.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { SMALL_GROUP_THRESHOLD } from '../lib/smallGroup.js';
import { audienceForPost, publishCommitted, publishRealtimeEvent, publishSelfChanged } from '../realtime/publish.js';
import { authorKeyRefusal as authorKeyRefusalIn } from './authorKey.js';
import { AUTHOR_KEY, FRANKING_VALUE, PLAIN_LIMITS, SEALED_MEETING_WHERE_MAX, SEALED_OPTION_MAX, SEALED_POST_LABEL_MAX, SEALED_POST_MAX, SEALED_QUESTION_MAX, SEALED_TEXT, KEY_NOT_NEWEST, sealedUnderOldKey } from './sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import { MAX_SENT_MENTIONS, SENT_MENTION_PATTERN, sentMentionHandles } from './mentions.js';
import { enqueueNotificationDigest } from '../notifications/queue.js';
import { enqueuePollCollapse } from './pollCollapseQueue.js';
import { dismissReferences, listReferences, readReferenceMark } from './references.js';
import {
  countParticipants,
  getParticipantCanPost,
  isParticipantLead,
  setParticipantCanPostByHandle,
} from '../participants/repository.js';
import { isInitiativeFrozen, mutateUnlessInitiativeFrozen, touchOrganizerActivity } from '../initiatives/repository.js';
import { reportedPostIdsForViewer } from '../reports/repository.js';
import {
  addAgreement,
  agreeCountsForPosts,
  agreedPostIdsForParticipant,
  castPollVote,
  collapseClosedPolls,
  countAgreements,
  countPostFilesForInitiative,
  countPostImagesForInitiative,
  countRepliesToPost,
  currentEditedAt,
  isPostTextSealed,
  deletePostUnlessFrozen,
  findPostById,
  findRepliesToPost,
  getPostAttribution,
  MAX_REPLIES_PER_POST,
  getPostFile,
  getPostImage,
  insertPost,
  isPollClosed,
  listPosts,
  listPostHeads,
  ownPollAnswersForPosts,
  ownPollRowsForPosts,
  POST_LABELS,
  removeAgreement,
  setOrganizerAgreed,
  storePostFile,
  storePostImage,
  updatePostContent,
  type Post,
  type PostAuthorType,
  type PostLabel,
  type PostType,
  type PostAudience,
  type OwnPollRow,
} from './repository.js';
import {
  checkPollAnswer,
  ownAnswerOnWire,
  POLL_ANSWERS,
  tallyPoll,
  totalsFrom,
  withOwnAnswer,
  wireFrozenTally,
  wireTally,
  frozenRespondents,
  type PollAnswerBody,
  type PollAnswers,
  type PollTallyEntry,
  type RawPollTally,
} from './pollAnswers.js';
import { ImageError, processUploadedImage } from './image.js';
import { PdfError, processUploadedPdf } from './pdf.js';
import { runDetached } from '../secrets/requestDekCache.js';
import {
  recordPostDeletion,
  listPostDeletions,
  dismissPostDeletion,
  dismissAllPostDeletions,
} from './deletionMarkers.js';

const MAX_IMAGES_PER_INITIATIVE = 2000;
const MAX_FILES_PER_INITIATIVE = 2000;

const DEFAULT_PAGE_LIMIT = 40;
const MAX_PAGE_LIMIT = 200;

const listPostsSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE_LIMIT },
      beforeCreatedAt: { type: 'string', format: 'date-time' },
      beforeId: { type: 'string', maxLength: 64 },
      afterCreatedAt: { type: 'string', format: 'date-time' },
      afterId: { type: 'string', maxLength: 64 },
      heads: { type: 'boolean' },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

interface ListPostsQuery {
  limit?: number;
  beforeCreatedAt?: string;
  beforeId?: string;
  afterCreatedAt?: string;
  afterId?: string;
  heads?: boolean;
}

const createPostSchema = {
  body: {
    type: 'object',
    required: ['type'],
    additionalProperties: false,
    properties: {
      type: { type: 'string', enum: ['update', 'poll'] },
      content: { type: 'string', minLength: 1, maxLength: PLAIN_LIMITS.post },
      contentSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_POST_MAX },
      mentions: { type: 'array', items: { type: 'string', pattern: SENT_MENTION_PATTERN }, maxItems: MAX_SENT_MENTIONS },
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
      authorKey: { type: 'string', pattern: AUTHOR_KEY },
      question: { type: 'string', minLength: 1, maxLength: PLAIN_LIMITS.pollQuestion },
      options: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: PLAIN_LIMITS.pollOption },
        minItems: 2,
        maxItems: 10,
      },
      questionSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_QUESTION_MAX },
      optionsSealed: {
        type: 'array',
        items: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_OPTION_MAX },
        minItems: 2,
        maxItems: 10,
      },
      closesAt: { type: 'string', format: 'date-time' },
      notify: { type: 'boolean' },
      threshold: { type: 'integer', minimum: 1, maximum: 100 },
      answers: { type: 'string', enum: [...POLL_ANSWERS] },
      maxChoices: { type: 'integer', minimum: 2, maximum: 10 },
      managementResponse: { type: 'boolean' },
      postLabel: { type: 'string', enum: [...POST_LABELS] },
      labelSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_POST_LABEL_MAX },
      replyToId: { type: 'string', maxLength: 64 },
      image: {
        type: 'object',
        additionalProperties: false,
        required: ['dataBase64'],
        properties: {
          dataBase64: { type: 'string', minLength: 1, maxLength: 11_000_000 },
        },
      },
      file: {
        type: 'object',
        additionalProperties: false,
        required: ['dataBase64', 'fileName'],
        properties: {
          dataBase64: { type: 'string', minLength: 1, maxLength: 11_000_000 },
          fileName: { type: 'string', minLength: 1, maxLength: 255 },
        },
      },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

interface CreatePostBody {
  type: PostType;
  content?: string;
  contentSealed?: string;
  mentions?: string[];
  question?: string;
  options?: string[];
  questionSealed?: string;
  optionsSealed?: string[];
  frankingTag?: string;
  authorKey?: string;
  closesAt?: string;
  notify?: boolean;
  threshold?: number;
  answers?: PollAnswers;
  maxChoices?: number;
  managementResponse?: boolean;
  postLabel?: PostLabel;
  labelSealed?: string;
  replyToId?: string;
  image?: { dataBase64: string };
  file?: { dataBase64: string; fileName: string };
}

const submitResponseSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      optionValue: { type: 'string', minLength: 1, maxLength: 100 },
      optionValues: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: 100 },
        minItems: 1,
        maxItems: 10,
      },
      optionIndex: { type: 'integer', minimum: 0, maximum: 9 },
      optionIndexes: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 9 }, minItems: 1, maxItems: 10 },
      scores: {
        type: 'array',
        items: { type: 'integer', minimum: 0, maximum: 5 },
        minItems: 2,
        maxItems: 10,
      },
    },
  },
  params: {
    type: 'object',
    required: ['postId'],
    properties: { postId: { type: 'string' } },
  },
} as const;

type SubmitResponseBody = PollAnswerBody;

const moderateSchema = {
  body: {
    type: 'object',
    required: ['handle'],
    additionalProperties: false,
    properties: {
      handle: { type: 'string', minLength: 1, maxLength: 32 },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

interface ModerateBody {
  handle: string;
}

const editSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      content: { type: 'string', minLength: 1, maxLength: PLAIN_LIMITS.post },
      contentSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_POST_MAX },
      mentions: { type: 'array', items: { type: 'string', pattern: SENT_MENTION_PATTERN }, maxItems: MAX_SENT_MENTIONS },
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
      authorKey: { type: 'string', pattern: AUTHOR_KEY },
      sealedParent: { type: 'string', maxLength: 64 },
      expectedEditedAt: { type: ['string', 'null'] },
    },
  },
  params: {
    type: 'object',
    required: ['postId'],
    properties: { postId: { type: 'string' } },
  },
} as const;

const POLL_DEFAULT_CLOSE_MS = 7 * 24 * 60 * 60 * 1000;

function withoutTally<T extends { tally?: PollTallyEntry[]; responded?: number }>(entry: T): Omit<T, 'tally' | 'responded'> {
  const clone: Partial<T> = { ...entry };
  delete clone.tally;
  delete clone.responded;
  return clone as Omit<T, 'tally' | 'responded'>;
}

async function replyToWithheld(db: Queryable, postId: string, post: { replyTo?: unknown }): Promise<boolean> {
  if (post.replyTo) return false;
  const { rows } = await db.query<{ reply_to_post_id: string | null }>('select reply_to_post_id from posts where id = $1', [postId]);
  return rows[0]?.reply_to_post_id != null;
}

// A post sent to any client leaves out the author's internal member ID, and a closed poll's kept result,
// which is sent only as its tally.
function toWirePost<T extends { authorParticipantId?: string | null; frozenResult?: unknown }>(post: T): Omit<T, 'authorParticipantId' | 'frozenResult'> {
  const clone: Partial<T> = { ...post };
  delete clone.authorParticipantId;
  delete clone.frozenResult;
  return clone as Omit<T, 'authorParticipantId' | 'frozenResult'>;
}

// A room message carries text, plain or sealed, and may be a reply or a meeting. It has no field for a
// poll, a notification or an attachment.
const createRoomPostSchema = {
  body: {
    type: 'object',
    properties: {
      content: { type: 'string', maxLength: PLAIN_LIMITS.post },
      contentSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_POST_MAX },
      mentions: { type: 'array', items: { type: 'string', pattern: SENT_MENTION_PATTERN }, maxItems: MAX_SENT_MENTIONS },
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
      authorKey: { type: 'string', pattern: AUTHOR_KEY },
      replyToId: { type: 'string', maxLength: 64 },
      meeting: {
        type: 'object',
        required: ['at', 'mode'],
        additionalProperties: false,
        properties: {
          at: { type: 'string', maxLength: 64 },
          mode: { type: 'string', enum: ['in_person', 'virtual'] },
          where: { type: 'string', maxLength: MEETING_WHERE_MAX },
          whereSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_MEETING_WHERE_MAX },
        },
      },
    },
    additionalProperties: false,
  },
} as const;

interface CreateRoomPostBody {
  content?: string;
  contentSealed?: string;
  mentions?: string[];
  frankingTag?: string;
  authorKey?: string;
  replyToId?: string;
  meeting?: { at: string; mode: 'in_person' | 'virtual'; where?: string; whereSealed?: string };
}

const roomAnswerSchema = {
  body: { type: 'object', required: ['answer'], additionalProperties: false, properties: { answer: { type: 'string', enum: ['yes', 'no'] } } },
} as const;

export async function registerPostRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'post-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const authorKeyRefusal = (writerId: string | null, sent: string | undefined) => authorKeyRefusalIn(app.db, writerId, sent);

  const referenceWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'post-reference-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const repliesReadRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'post-replies-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Writes a post in the feed or the Verified chat, the channel taken from the route. The Verified chat
  // answers not found to anyone outside it, and takes no notification, management label or attachment.
  const createChannelPost = async (
    request: FastifyRequest<{ Body: CreatePostBody; Params: { id: string } }>,
    reply: FastifyReply,
    audience: 'all' | 'verified',
  ) => {
      const { id: initiativeId } = request.params;
      const auth = request.auth;
      const isOrganizer = auth?.role === 'organizer' && auth.initiativeId === initiativeId;
      const isParticipant = auth?.role === 'participant' && auth.initiativeId === initiativeId;
      if (!isOrganizer && !isParticipant) {
        reply.code(403);
        return { error: 'forbidden' };
      }
      if (audience === 'verified' && !(await canReadVerified(app.db, app.keyManager, auth, initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }

      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }

      const { type, closesAt, notify = false, replyToId, contentSealed, questionSealed, optionsSealed } = request.body;
      const pollSealed = questionSealed !== undefined || optionsSealed !== undefined;
      const textSealed = contentSealed !== undefined || pollSealed;
      if ((request.body.mentions !== undefined || request.body.frankingTag !== undefined || request.body.authorKey !== undefined) && !textSealed) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      // Sealed text comes without an attachment, with its franking tag and, from a member, their key
      // fingerprint, and under the newest key of the channel.
      if (textSealed) {
        const fitsMessage = type === 'update' && contentSealed !== undefined && !pollSealed;
        const fitsPoll = type === 'poll' && questionSealed !== undefined && optionsSealed !== undefined && contentSealed === undefined;
        const plainBeside = request.body.content !== undefined || request.body.question !== undefined || request.body.options !== undefined;
        if (!(fitsMessage || fitsPoll) || plainBeside || request.body.image || request.body.file) {
          reply.code(400);
          return { error: 'sealed_text_not_allowed' };
        }
        if (request.body.frankingTag === undefined) {
          reply.code(409);
          return { error: 'update_required' };
        }
        const keyRefusal = await authorKeyRefusal(isParticipant ? auth!.subjectId : null, request.body.authorKey);
        if (keyRefusal) {
          reply.code(keyRefusal === 'author_key_not_allowed' ? 400 : 409);
          return { error: keyRefusal };
        }
        if (await sealedUnderOldKey(app.db, initiativeId, audience, [contentSealed, questionSealed, ...(optionsSealed ?? [])])) {
          reply.code(409);
          return { error: KEY_NOT_NEWEST };
        }
      }
      if (!textSealed && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const content = textSealed ? contentSealed : request.body.content;
      const question = pollSealed ? questionSealed : request.body.question;
      const options = pollSealed ? optionsSealed : request.body.options;
      if (audience === 'verified' && (notify || request.body.managementResponse || request.body.postLabel || request.body.labelSealed !== undefined || request.body.image || request.body.file)) {
        reply.code(400);
        return { error: 'not_in_verified_chat' };
      }

      let authorType: PostAuthorType;
      let authorParticipantId: string | null;
      let willNotify: boolean;

      const lead = isParticipant && (await isLead(app.db, auth, initiativeId));

      // A member who is not one of the organizers posts messages only, and never notifies. A muted member
      // cannot post, nor an unconfirmed one while the organizer lets only confirmed members post.
      if (isParticipant) {
        if (type !== 'update' && !lead) {
          reply.code(403);
          return { error: 'participants_can_only_post_messages' };
        }
        if (type === 'update') {
          if (!content) {
            reply.code(400);
            return { error: 'content_required' };
          }
        } else {
          if (!question || !options) {
            reply.code(400);
            return { error: 'question_and_options_required' };
          }
          if (!pollSealed && new Set(options.map((o) => o.trim().toLowerCase())).size !== options.length) {
            reply.code(400);
            return { error: 'duplicate_options' };
          }
        }
        const canPost = await getParticipantCanPost(app.db, auth!.subjectId);
        if (!canPost) {
          reply.code(403);
          return { error: 'chat_disabled' };
        }
        const joining = await readJoiningSettings(app.db, initiativeId, app.keyManager);
        if (joining?.postingConfirmedOnly) {
          const { rows: seatRows } = await app.db.query<{ confirmed: boolean }>(
            'select confirmed from participants where id = $1 and initiative_id = $2',
            [auth!.subjectId, initiativeId],
          );
          if (!seatRows[0]?.confirmed) {
            reply.code(403);
            return { error: 'posting_confirmed_only' };
          }
        }
        authorType = 'participant';
        authorParticipantId = auth!.subjectId;
        willNotify = lead ? notify : false;
      } else {
        if (type === 'update') {
          if (!content) {
            reply.code(400);
            return { error: 'content_required' };
          }
        } else {
          if (!question || !options) {
            reply.code(400);
            return { error: 'question_and_options_required' };
          }
          if (!pollSealed && new Set(options.map((o) => o.trim().toLowerCase())).size !== options.length) {
            reply.code(400);
            return { error: 'duplicate_options' };
          }
        }
        // The organizer posts in the organizer's voice, with no member ID on the post, and an operator's
        // mute stops them too.
        if (await isPublishingBlocked(app.db, auth, initiativeId)) {
          reply.code(403);
          return { error: 'chat_disabled' };
        }
        authorType = 'organizer';
        authorParticipantId = null;
        willNotify = notify;
      }

      // A reply must be a message answering a visible post in the same group and channel, and a post has
      // at most 500 replies.
      if (replyToId !== undefined) {
        if (type !== 'update') {
          reply.code(400);
          return { error: 'reply_must_be_a_message' };
        }
        const parent = await findPostById(app.db, replyToId, app.keyManager, { includeWithheld: false });
        if (!parent || parent.initiativeId !== initiativeId || parent.audience !== audience) {
          reply.code(400);
          return { error: 'reply_target_not_found' };
        }
        if ((await countRepliesToPost(app.db, replyToId)) >= MAX_REPLIES_PER_POST) {
          reply.code(400);
          return { error: 'reply_limit_reached' };
        }
        willNotify = false;
      }

      const { threshold, managementResponse = false, postLabel } = request.body;
      if (threshold !== undefined && (type !== 'poll' || options?.length !== 2)) {
        reply.code(400);
        return { error: 'threshold_needs_a_two_option_poll' };
      }
      const { answers = 'one', maxChoices } = request.body;
      if (answers !== 'one' && type !== 'poll') {
        reply.code(400);
        return { error: 'answers_are_for_polls' };
      }
      if (answers !== 'one' && threshold !== undefined) {
        reply.code(400);
        return { error: 'strike_vote_takes_one_answer' };
      }
      if (answers === 'several' && (maxChoices === undefined || maxChoices > (options?.length ?? 0))) {
        reply.code(400);
        return { error: 'max_choices_out_of_range' };
      }
      if (answers !== 'several' && maxChoices !== undefined) {
        reply.code(400);
        return { error: 'max_choices_needs_several_answers' };
      }
      if (managementResponse && type !== 'update') {
        reply.code(400);
        return { error: 'management_label_is_for_messages' };
      }
      if (postLabel && type !== 'update') {
        reply.code(400);
        return { error: 'label_is_for_messages' };
      }
      if (postLabel && managementResponse) {
        reply.code(400);
        return { error: 'one_label_per_message' };
      }
      const labelSealed = request.body.labelSealed;
      if (labelSealed !== undefined && (!textSealed || type !== 'update')) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (textSealed && (managementResponse || postLabel)) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      if (labelSealed !== undefined && (await sealedUnderOldKey(app.db, initiativeId, 'all', [labelSealed]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }

      let closesAtDate: Date | null = null;
      if (type === 'poll') {
        if (closesAt) {
          closesAtDate = new Date(closesAt);
          if (closesAtDate.getTime() <= Date.now()) {
            reply.code(400);
            return { error: 'poll_closes_at_must_be_in_the_future' };
          }
        } else {
          closesAtDate = new Date(Date.now() + POLL_DEFAULT_CLOSE_MS);
        }
      }

      // Photos and PDFs are refused unless uploads are turned on. Then each file is cleaned and passes the
      // content check before anything is stored.
      if (!config.mediaUploadsEnabled && (request.body.image || request.body.file)) {
        reply.code(403);
        return { error: 'uploads_disabled' };
      }

      let processedImage: Awaited<ReturnType<typeof processUploadedImage>> | null = null;
      if (request.body.image) {
        if ((await countPostImagesForInitiative(app.db, initiativeId)) >= MAX_IMAGES_PER_INITIATIVE) {
          reply.code(400);
          return { error: 'image_quota_exceeded' };
        }
        try {
          processedImage = await processUploadedImage(request.body.image.dataBase64);
        } catch (err) {
          if (err instanceof ImageError) {
            reply.code(400);
            return { error: err.message };
          }
          throw err;
        }
      }

      let processedFile: Awaited<ReturnType<typeof processUploadedPdf>> | null = null;
      if (request.body.file) {
        if ((await countPostFilesForInitiative(app.db, initiativeId)) >= MAX_FILES_PER_INITIATIVE) {
          reply.code(400);
          return { error: 'file_quota_exceeded' };
        }
        try {
          processedFile = await processUploadedPdf(request.body.file.dataBase64, request.body.file.fileName);
        } catch (err) {
          if (err instanceof PdfError) {
            reply.code(400);
            return { error: err.message };
          }
          throw err;
        }
      }

      if (processedImage) {
        const verdict = await app.contentScanner.scan(processedImage.bytes, processedImage.mimeType);
        if (!verdict.safe) {
          reply.code(422);
          return { error: 'content_rejected' };
        }
      }
      if (processedFile) {
        const verdict = await app.contentScanner.scan(processedFile.bytes, 'application/pdf');
        if (!verdict.safe) {
          reply.code(422);
          return { error: 'content_rejected' };
        }
      }

      const client = await app.db.connect();
      let post;
      let shouldNotify = false;
      try {
        await client.query('begin');
        // Under the group's lock the post is refused while the group is frozen, under a legal hold or
        // closing, and the caller's standing, mute and access to the channel are read again.
        const held = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for update',
          [initiativeId],
        );
        const g = held.rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        if (replyToId !== undefined) {
          await client.query('select 1 from posts where id = $1 for update', [replyToId]);
          if ((await countRepliesToPost(client, replyToId)) >= MAX_REPLIES_PER_POST) {
            await client.query('rollback');
            reply.code(400);
            return { error: 'reply_limit_reached' };
          }
        }
        if (isOrganizer && !(await organizerCredentialStillLive(client, auth, initiativeId))) {
          await client.query('rollback');
          reply.code(403);
          return { error: 'session_superseded' };
        }
        const freshlyBlocked = await isPublishingBlocked(client, auth, initiativeId);
        if (freshlyBlocked) {
          await client.query('rollback');
          reply.code(403);
          return { error: 'chat_disabled' };
        }
        const freshLead = isParticipant ? await isLead(client, auth, initiativeId) : true;
        shouldNotify = isParticipant ? (freshLead ? willNotify : false) : willNotify;
        if (isParticipant && !freshLead && type !== 'update') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'participants_can_only_post_messages' };
        }
        if (audience === 'verified' && !(await canReadVerified(client, app.keyManager, auth, initiativeId))) {
          await client.query('rollback');
          reply.code(404);
          return { error: 'not_found' };
        }
        post = await insertPost(client, {
          initiativeId,
          audience,
          type,
          content: type === 'update' ? content! : null,
          question: type === 'poll' ? question! : null,
          options: type === 'poll' ? options! : null,
          closesAt: closesAtDate,
          authorType,
          authorParticipantId,
          notify: shouldNotify,
          authorLead: isParticipant ? freshLead : true,
          replyToPostId: replyToId ?? null,
          threshold: type === 'poll' ? (threshold ?? null) : null,
          pollAnswers: type === 'poll' ? answers : undefined,
          maxChoices: type === 'poll' && answers === 'several' ? (maxChoices ?? null) : null,
          managementResponse: type === 'update' ? managementResponse : false,
          postLabel: type === 'update' ? (postLabel ?? null) : null,
          postLabelSealed: type === 'update' && textSealed ? (labelSealed ?? null) : null,
          textSealed,
          ...(textSealed ? { mentionHandles: sentMentionHandles(request.body.mentions), frankingTag: request.body.frankingTag, authorKey: request.body.authorKey } : {}),
        }, app.keyManager);
        if (processedImage) {
          await storePostImage(client, post.id, processedImage.mimeType, processedImage.bytes, app.keyManager);
        }
        if (processedFile) {
          await storePostFile(client, post.id, processedFile.fileName, processedFile.byteSize, processedFile.bytes, app.keyManager);
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      const wirePost = {
        ...toWirePost(post.type === 'poll' ? { ...post, tally: [], responded: 0 } : post),
        agreeCount: 0,
        iAgreed: false,
        hasImage: processedImage !== null,
        hasFile: processedFile !== null,
        fileName: processedFile?.fileName ?? null,
      };
      const bestEffort = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
        try {
          await fn();
        } catch (err) {
          app.log.warn({ err }, `post created but a post-commit side effect failed: ${label}`);
        }
      };
      // The new post is broadcast to its channel's readers only. A notification is queued only from the
      // feed, for a poll or an update sent with notify, and a poll's closing is scheduled.
      await bestEffort('realtime publish', () =>
        publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, audienceForPost(audience)));
      if (isOrganizer) {
        await bestEffort('activity touch', () => touchOrganizerActivity(app.db, initiativeId));
      }
      if (audience === 'all' && (type === 'poll' || shouldNotify)) {
        await bestEffort('notification enqueue', () =>
          enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: type }));
      }
      if (type === 'poll' && closesAtDate) {
        await bestEffort('poll-collapse enqueue', () =>
          enqueuePollCollapse(app.pollCollapseQueue, post.id, closesAtDate.getTime() - Date.now()));
      }

      reply.code(201);
      return wirePost;
  };

  app.post<{ Body: CreatePostBody; Params: { id: string } }>(
    '/initiatives/:id/posts',
    { schema: createPostSchema, preHandler: [requireAuth(config), writeRateLimit], bodyLimit: 24 * 1024 * 1024 },
    (request, reply) => createChannelPost(request, reply, 'all'),
  );
  app.post<{ Body: CreatePostBody; Params: { id: string } }>(
    '/initiatives/:id/verified/posts',
    { schema: createPostSchema, preHandler: [requireAuth(config), writeRateLimit], bodyLimit: 24 * 1024 * 1024 },
    (request, reply) => createChannelPost(request, reply, 'verified'),
  );

  // Serves a post's photo to a caller who may read the post, and it is never cached.
  app.get<{ Params: { postId: string } }>(
    '/posts/:postId/image',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth!;
      const { postId } = request.params;
      const post = await visiblePost(auth, postId);
      if (!post) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      const image = await getPostImage(app.db, postId, app.keyManager);
      if (!image) {
        reply.code(404);
        return { error: 'no_image' };
      }
      reply.header('Cache-Control', 'no-store');
      reply.type(image.mimeType);
      return reply.send(image.bytes);
    },
  );

  // Serves a post's PDF to a caller who may read the post, as a download only, never cached, under a
  // policy that lets it load nothing and run nothing.
  app.get<{ Params: { postId: string } }>(
    '/posts/:postId/file',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth!;
      const { postId } = request.params;
      const post = await visiblePost(auth, postId);
      if (!post) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      const file = await getPostFile(app.db, postId, app.keyManager);
      if (!file) {
        reply.code(404);
        return { error: 'no_file' };
      }
      reply.header('Cache-Control', 'no-store');
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header(
        'Content-Disposition',
        `attachment; filename="${file.fileName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      );
      reply.type('application/pdf');
      return reply.send(file.bytes);
    },
  );

  // One post, or its direct replies, for a caller who may read the post, without a live poll's running
  // counts. Reading replies is rate limited per account.
  app.get<{ Params: { postId: string } }>(
    '/posts/:postId',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth!;
      const post = await visiblePost(auth, request.params.postId);
      if (!post) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      return toWirePost(post);
    },
  );

  app.get<{ Params: { postId: string } }>(
    '/posts/:postId/replies',
    { preHandler: [requireAuth(config), repliesReadRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const parent = await visiblePost(auth, request.params.postId);
      if (!parent) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      const replies = await findRepliesToPost(app.db, request.params.postId, app.keyManager);
      return replies.map((r) => toWirePost(r));
    },
  );

  // A page of one channel's posts, the channel taken from the route, with agreement counts, the caller's
  // own agreements, votes and reports, and in the room the organizers' answers to team meetings.
  const listChannelPage = async (
    request: FastifyRequest<{ Params: { id: string }; Querystring: ListPostsQuery }>,
    reply: FastifyReply,
    audience: PostAudience,
  ) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'wrong_initiative' };
      }

      const limit = request.query.limit ?? DEFAULT_PAGE_LIMIT;
      const { beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
      const before =
        beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
      const after =
        afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;

      if (request.query.heads) {
        return { heads: await listPostHeads(app.db, initiativeId, { audience, limit, before, after }, app.keyManager) };
      }

      const posts = await listPosts(app.db, initiativeId, { audience, limit, before, after }, app.keyManager);

      const livePollIds = posts.filter((post) => post.type === 'poll' && post.frozenResult === undefined).map((post) => post.id);
      const scheduleCollapse = (): void => {
        const toCollapse = posts
          .filter((post) => post.type === 'poll' && post.frozenResult === undefined && isPollClosed(post))
          .map((post) => post.id);
        if (toCollapse.length > 0) {
          runDetached(() => {
            void collapseClosedPolls(app.db, toCollapse, app.keyManager).catch((err) =>
              app.log.warn({ err }, 'poll collapse-on-read failed'),
            );
          });
        }
      };
      const split =
        livePollIds.length > 0 &&
        (await countsAreSplit(
          app.db,
          app.redis,
          initiativeId,
          (await readJoiningSettings(app.db, initiativeId, app.keyManager))?.codeIsEnough === true,
        ));
      const tallyMark = snapshotMark(config.rosterVisibilityWindowMs);
      const [tallies, agreeCounts, reportedIds] = await Promise.all([
        Promise.all(
          livePollIds.map(async (id) => [id, await pollSnapshot(app.redis, id, config.rosterVisibilityWindowMs, (asOf) => tallyPoll(app.db, id, asOf))] as const),
        ).then((entries) => new Map<string, RawPollTally>(entries)),
        agreeCountsForPosts(app.db, posts.map((post) => post.id)),
        memberParticipantId(app.db, request.auth, initiativeId).then((pid) => reportedPostIdsForViewer(app.db, app.keyManager, pid)),
      ]);

      const attachTally = (post: Post): Post & { tally?: PollTallyEntry[]; responded?: number } => {
        if (post.type !== 'poll') return post;
        if (post.frozenResult) {
          return { ...post, tally: wireFrozenTally(post.frozenResult), responded: frozenRespondents(post.frozenResult) };
        }
        const totals = totalsFrom(tallies.get(post.id) ?? [], post.options?.length ?? 0, post.pollAnswers ?? 'one');
        return { ...post, tally: wireTally(totals, post.options, split), responded: totals.respondents };
      };

      const meetingPosts = audience === 'leads' ? posts.filter((post) => post.roomMeeting !== null) : [];
      const roomSeat = meetingPosts.length > 0 ? await memberParticipantId(app.db, request.auth, initiativeId) : null;
      const roomDek = meetingPosts.length > 0 ? await contentDekRef(app.db, initiativeId) : null;
      const roomAnswers = roomDek
        ? await roomAnswersForPosts(app.db, app.keyManager, roomDek, meetingPosts.map((post) => post.id))
        : new Map<string, never[]>();
      const withAgree = (entry: Post & { tally?: PollTallyEntry[]; responded?: number; myResponse?: string | null }, iAgreed?: boolean) => ({
        ...toWirePost(entry),
        ...(audience === 'leads' && entry.roomMeeting ? { roomMeeting: wireRoomMeeting(entry.roomMeeting, roomAnswers.get(entry.id) ?? [], roomSeat) } : {}),
        agreeCount: agreeCounts.get(entry.id) ?? 0,
        iReported: reportedIds.has(entry.id),
        ...(iAgreed === undefined ? {} : { iAgreed }),
      });

      if (request.auth.role === 'participant') {
        const [agreedIds, ownResponses] = await Promise.all([
          agreedPostIdsForParticipant(app.db, app.keyManager, posts.map((post) => post.id), request.auth.subjectId),
          ownPollAnswersForPosts(app.db, livePollIds, request.auth.subjectId, app.keyManager),
        ]);
        const withMyResponse = posts.map((post) => {
          const entry = attachTally(post);
          if (entry.type !== 'poll') {
            return entry;
          }
          // Anyone signed in as a member, co-organizers included, sees a poll's counts only once it has
          // closed. Only the organizer's page carries them while it is open.
          const myResponse = ownAnswerOnWire(entry.pollAnswers ?? 'one', entry.options, ownResponses.get(entry.id));
          if (!isPollClosed(entry)) {
            return { ...withoutTally(entry), ...myResponse };
          }
          return { ...entry, ...myResponse };
        });
        scheduleCollapse();
        return withMyResponse.map((entry) => withAgree(entry, agreedIds.has(entry.id)));
      }

      const organizerSeat = await memberParticipantId(app.db, request.auth, initiativeId);
      const ownAgreed = organizerSeat
        ? await agreedPostIdsForParticipant(app.db, app.keyManager, posts.map((post) => post.id), organizerSeat)
        : new Set<string>();
      const ownRows = organizerSeat ? await ownPollRowsForPosts(app.db, livePollIds, organizerSeat, app.keyManager) : new Map<string, OwnPollRow>();
      const addedFor = new Set<string>();
      for (const [pollId, own] of ownRows) {
        if (!tallyMark.asOf || own.respondedAt < tallyMark.asOf) continue;
        tallies.set(pollId, withOwnAnswer(tallies.get(pollId) ?? [], own.answer, own.confirmed));
        addedFor.add(pollId);
      }
      const tallyAsOf = tallyMark.asOf ? tallyMark.asOf.toISOString() : null;
      scheduleCollapse();
      return posts.map((post) => {
        const entry = attachTally(post);
        if (entry.type !== 'poll') return withAgree(entry, ownAgreed.has(entry.id));
        const wire = withAgree({ ...entry, ...ownAnswerOnWire(entry.pollAnswers ?? 'one', entry.options, ownRows.get(entry.id)?.answer) }, ownAgreed.has(entry.id));
        return entry.frozenResult ? wire : { ...wire, tallyAsOf, myAnswerAdded: addedFor.has(entry.id) };
      });
  };

  // The check every route on one post goes through: the post must be in the caller's group and not
  // withheld, a room post needs organizer standing and a Verified chat post a reader of that chat.
  // Anything else reads as not found.
  async function visiblePost(
    auth: { initiativeId?: string; role?: string; subjectId?: string } | undefined,
    postId: string,
  ): Promise<Post | null> {
    if (!auth?.initiativeId) return null;
    const post = await findPostById(app.db, postId, app.keyManager, { includeWithheld: false });
    if (!post || post.initiativeId !== auth.initiativeId) return null;
    if (post.audience === 'all') return post;
    if (post.audience === 'verified') {
      return (await canReadVerified(app.db, app.keyManager, auth as MemberAuth, post.initiativeId)) ? post : null;
    }
    return (await isLead(app.db, auth as MemberAuth, post.initiativeId)) ? post : null;
  }

  app.get<{ Params: { id: string }; Querystring: ListPostsQuery }>(
    '/initiatives/:id/posts',
    { schema: listPostsSchema, preHandler: requireAuth(config) },
    (request, reply) => listChannelPage(request, reply, 'all'),
  );

  // The organizers' room, read only by the organizer and accepted co-organizers, checked in the database
  // on each request. Anyone else gets not found.
  app.get<{ Params: { id: string }; Querystring: ListPostsQuery }>(
    '/initiatives/:id/room/posts',
    { schema: listPostsSchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'wrong_initiative' };
      }
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      return listChannelPage(request, reply, 'leads');
    },
  );

  // The Verified chat, read only by the organizers and the members verified in person, checked on each
  // request. Anyone else gets not found.
  app.get<{ Params: { id: string }; Querystring: ListPostsQuery }>(
    '/initiatives/:id/verified/posts',
    { schema: listPostsSchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'wrong_initiative' };
      }
      if (!(await canReadVerified(app.db, app.keyManager, request.auth, initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      return listChannelPage(request, reply, 'verified');
    },
  );

  // Writes in the organizers' room, for the organizers only. Refused while frozen or muted, sealed text
  // needs the room key's newest epoch, standing is read again in the transaction, and the message is
  // broadcast to the organizers alone. It never notifies.
  app.post<{ Body: CreateRoomPostBody; Params: { id: string } }>(
    '/initiatives/:id/room/posts',
    { schema: createRoomPostSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const auth = request.auth;
      if (!auth || auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'wrong_initiative' };
      }
      if (!(await isLead(app.db, auth, initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (await isPublishingBlocked(app.db, auth, initiativeId)) {
        reply.code(403);
        return { error: 'chat_disabled' };
      }

      const meetingIn = request.body.meeting;
      const textSealed = request.body.contentSealed !== undefined;
      if ((request.body.mentions !== undefined || request.body.frankingTag !== undefined || request.body.authorKey !== undefined) && !textSealed) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      if (textSealed || meetingIn?.whereSealed !== undefined) {
        const mixed = !textSealed || request.body.content !== undefined
          || (meetingIn !== undefined && (meetingIn.whereSealed === undefined || meetingIn.where !== undefined));
        if (mixed) {
          reply.code(400);
          return { error: 'sealed_text_not_allowed' };
        }
        if (request.body.frankingTag === undefined) {
          reply.code(409);
          return { error: 'update_required' };
        }
        const keyRefusal = await authorKeyRefusal(auth.role === 'organizer' ? null : auth.subjectId, request.body.authorKey);
        if (keyRefusal) {
          reply.code(keyRefusal === 'author_key_not_allowed' ? 400 : 409);
          return { error: keyRefusal };
        }
        if (await sealedUnderOldKey(app.db, initiativeId, 'leads', [request.body.contentSealed, meetingIn?.whereSealed])) {
          reply.code(409);
          return { error: KEY_NOT_NEWEST };
        }
      }
      if (!textSealed && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const content = textSealed ? request.body.contentSealed! : (request.body.content ?? '').trim();
      let roomMeeting: { at: string; mode: 'in_person' | 'virtual'; where: string; whereSealed?: true } | null = null;
      if (meetingIn) {
        if (request.body.replyToId !== undefined) {
          reply.code(400);
          return { error: 'meeting_cannot_be_a_reply' };
        }
        const where = meetingIn.whereSealed ?? (meetingIn.where ?? '').trim();
        if (!where) {
          reply.code(400);
          return { error: 'meeting_where_required' };
        }
        const at = Date.parse(meetingIn.at);
        const now = Date.now();
        if (!Number.isFinite(at) || at <= now || at > now + MEETING_DAYS_AHEAD * DAY_MS) {
          reply.code(400);
          return { error: 'meeting_date_invalid' };
        }
        roomMeeting = { at: new Date(at).toISOString(), mode: meetingIn.mode, where, ...(meetingIn.whereSealed !== undefined ? { whereSealed: true as const } : {}) };
      } else if (!content) {
        reply.code(400);
        return { error: 'content_required' };
      }

      const { replyToId } = request.body;
      if (replyToId !== undefined) {
        const parent = await findPostById(app.db, replyToId, app.keyManager, { includeWithheld: false });
        if (!parent || parent.initiativeId !== initiativeId || parent.audience !== 'leads') {
          reply.code(400);
          return { error: 'reply_target_not_found' };
        }
        if ((await countRepliesToPost(app.db, replyToId)) >= MAX_REPLIES_PER_POST) {
          reply.code(400);
          return { error: 'reply_limit_reached' };
        }
      }

      const isOrganizer = auth.role === 'organizer';
      const authorType: PostAuthorType = isOrganizer ? 'organizer' : 'participant';

      let post: Post;
      const client = await app.db.connect();
      try {
        await client.query('begin');
        if (!(await isLead(client, auth, initiativeId))) {
          await client.query('rollback');
          reply.code(404);
          return { error: 'not_found' };
        }
        post = await insertPost(client, {
          initiativeId,
          audience: 'leads',
          type: 'update',
          content,
          question: null,
          options: null,
          closesAt: null,
          authorType,
          authorParticipantId: isOrganizer ? null : auth.subjectId,
          authorLead: true,
          replyToPostId: replyToId ?? null,
          roomMeeting,
          textSealed,
          ...(textSealed ? { mentionHandles: sentMentionHandles(request.body.mentions), frankingTag: request.body.frankingTag, authorKey: request.body.authorKey } : {}),
        }, app.keyManager);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      const wirePost = {
        ...toWirePost(post),
        ...(post.roomMeeting ? { roomMeeting: wireRoomMeeting(post.roomMeeting, [], null) } : {}),
        agreeCount: 0,
        iAgreed: false,
        hasImage: false,
        hasFile: false,
        fileName: null,
      };
      const bestEffort = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
        try {
          await fn();
        } catch (err) {
          app.log.warn({ err }, `room post created but a post-commit side effect failed: ${label}`);
        }
      };
      await bestEffort('realtime publish', () =>
        publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, 'lead'));
      if (isOrganizer) {
        await bestEffort('activity touch', () => touchOrganizerActivity(app.db, initiativeId));
      }

      reply.code(201);
      return wirePost;
    },
  );

  // One of the organizers answers a team meeting before it starts. Standing is read again under the
  // group's lock, and nothing is written while the group is frozen.
  app.post<{ Body: { answer: RoomAnswer }; Params: { postId: string } }>(
    '/posts/:postId/room-meeting/answer',
    { schema: roomAnswerSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const post = await visiblePost(request.auth, request.params.postId);
      if (!post || post.audience !== 'leads' || !post.roomMeeting) {
        reply.code(404);
        return { error: 'meeting_not_found' };
      }
      if (Date.parse(post.roomMeeting.at) <= Date.now()) {
        reply.code(409);
        return { error: 'meeting_started' };
      }
      const seat = await memberParticipantId(app.db, request.auth, post.initiativeId);
      if (!seat) {
        reply.code(404);
        return { error: 'meeting_not_found' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, post.initiativeId, async (client) => {
        if (!(await isLead(client, request.auth as MemberAuth, post.initiativeId))) return 'gone' as const;
        await setRoomAnswer(client, post.id, post.initiativeId, seat, request.body.answer, app.keyManager);
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'gone') {
        reply.code(404);
        return { error: 'meeting_not_found' };
      }
      const dek = (await contentDekRef(app.db, post.initiativeId))!;
      const answers = (await roomAnswersForPosts(app.db, app.keyManager, dek, [post.id])).get(post.id) ?? [];
      await publishCommitted(
        app.redis,
        request.log,
        post.initiativeId,
        { type: 'post_changed', postId: post.id, createdAt: post.createdAt.toISOString(), audience: 'leads' },
        'lead',
        'a team meeting answer',
      );
      return { roomMeeting: wireRoomMeeting(post.roomMeeting, answers, seat) };
    },
  );

  // Votes. Any member may vote, the organizer included, on a poll in the feed, or in the Verified chat
  // for its readers. Refused while the group is frozen, under a legal hold or closing, and once the poll
  // closes.
  app.post<{ Body: SubmitResponseBody; Params: { postId: string } }>(
    '/posts/:postId/responses',
    { schema: submitResponseSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.auth?.initiativeId;
      const voterId = initiativeId ? await memberParticipantId(app.db, request.auth, initiativeId) : null;
      if (!initiativeId || voterId === null) {
        reply.code(403);
        return { error: 'participant_only' };
      }

      const { postId } = request.params;
      const post = await findPostById(app.db, postId, app.keyManager, { includeWithheld: false });
      const pollReadable =
        post !== null &&
        post.initiativeId === initiativeId &&
        (post.audience === 'all' ||
          (post.audience === 'verified' && (await canReadVerified(app.db, app.keyManager, request.auth, initiativeId))));
      if (!post || !pollReadable) {
        reply.code(404);
        return { error: 'poll_not_found' };
      }
      if (await isInitiativeFrozen(app.db, post.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (post.type !== 'poll' || !post.options) {
        reply.code(400);
        return { error: 'not_a_poll' };
      }

      const checked = checkPollAnswer(
        { answers: post.pollAnswers ?? 'one', maxChoices: post.maxChoices, options: post.options },
        request.body,
      );
      if ('error' in checked) {
        reply.code(400);
        return { error: checked.error };
      }

      if (isPollClosed(post)) {
        reply.code(400);
        return { error: 'poll_locked' };
      }

      const voteOutcome = await castPollVote(
        app.db,
        { pollId: postId, participantId: voterId, answer: checked.answer },
        app.keyManager,
      );
      if (voteOutcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (voteOutcome !== 'ok') {
        reply.code(400);
        return { error: 'poll_locked' };
      }

      // Nothing about the tally is broadcast after a vote, and the voter's reply carries no counts. The
      // organizer's page shows the tally as of the last five-minute mark.
      return {};
    },
  );

  // Deletes a post. Any of the organizers may delete any post they can read, a member only their own while
  // not muted. Refused while frozen, checked again under the lock, and the removal is broadcast to the
  // post's channel only.
  app.post<{ Params: { postId: string } }>(
    '/posts/:postId/delete',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const { postId } = request.params;
      const post = await visiblePost(auth, postId);
      if (!post) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      if (await isInitiativeFrozen(app.db, post.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!(await isLead(app.db, auth, post.initiativeId))) {
        const isAuthor = auth.role === 'participant' && post.authorParticipantId === auth.subjectId;
        if (!isAuthor) {
          reply.code(403);
          return { error: 'forbidden' };
        }
        if (!(await getParticipantCanPost(app.db, auth.subjectId))) {
          reply.code(403);
          return { error: 'chat_disabled' };
        }
      }
      const deleteOutcome = await deletePostUnlessFrozen(app.db, postId, async (client) => {
        if (await isLead(client, auth, post.initiativeId)) return true;
        const isAuthor = auth.role === 'participant' && post.authorParticipantId === auth.subjectId;
        return isAuthor && (await getParticipantCanPost(client, auth.subjectId)) === true;
      },
      (client) =>
        recordPostDeletion(client, {
          initiativeId: post.initiativeId,
          deletedByParticipantId: auth.role === 'participant' ? auth.subjectId : null,
          postAuthorParticipantId: post.authorParticipantId,
          postCreatedAt: post.createdAt,
          audience: post.audience,
        }),
      );
      if (deleteOutcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (deleteOutcome === 'unauthorized') {
        reply.code(403);
        return { error: 'forbidden' };
      }
      if (deleteOutcome === 'not_found') {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      await publishRealtimeEvent(app.redis, post.initiativeId, { type: 'post_deleted', postId }, audienceForPost(post.audience)).catch((err: unknown) =>
        request.log.warn({ err }, 'post deleted but the realtime post_deleted publish failed'),
      );
      reply.code(204);
    },
  );

  // The records of co-organizers' deletions are read and cleared by the organizer alone, never by a
  // co-organizer. Reads are capped at 50, with the total.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/post-deletions',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (auth?.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const page = await listPostDeletions(app.db, auth.initiativeId, app.keyManager);
      return {
        deletions: page.markers.map((m) => ({
          id: m.id,
          deletedByName: m.deletedByName,
          deletedBy: m.deletedBy,
          deletedByHandle: m.deletedByHandle,
          postCreatedAt: m.postCreatedAt.toISOString(),
          audience: m.audience,
        })),
        total: page.total,
      };
    },
  );

  app.post<{ Params: { id: string; markerId: string } }>(
    '/initiatives/:id/post-deletions/:markerId/dismiss',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (auth?.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      await dismissPostDeletion(app.db, auth.initiativeId, request.params.markerId);
      reply.code(204);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/post-deletions/dismiss-all',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (auth?.role !== 'organizer' || auth.initiativeId !== request.params.id) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const cleared = await dismissAllPostDeletions(app.db, auth.initiativeId);
      return { cleared };
    },
  );

  // Edits a post's text. A member edits their own messages, the organizer their own posts in the
  // organizer's voice, and any of the organizers an event record's own words. Text the server wrote stays
  // as it is.
  app.post<{ Body: { content?: string; contentSealed?: string; mentions?: string[]; frankingTag?: string; authorKey?: string; sealedParent?: string; expectedEditedAt?: string | null }; Params: { postId: string } }>(
    '/posts/:postId/edit',
    { schema: editSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth!;
      const { postId } = request.params;
      const post = await visiblePost(auth, postId);
      if (!post) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      // A sealed post takes only sealed text, and a plain post's edit may seal it, so a post never goes
      // from sealed back to plain.
      const sealing = post.textSealed !== true && request.body.contentSealed !== undefined && request.body.content === undefined;
      if (sealing) {
        if (post.hasImage || post.hasFile || post.roomMeeting || (await replyToWithheld(app.db, postId, post))) {
          reply.code(400);
          return { error: 'sealed_text_not_allowed' };
        }
        if (request.body.sealedParent === undefined) {
          reply.code(409);
          return { error: 'update_required' };
        }
      } else if (request.body.sealedParent !== undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const sealed = post.textSealed === true || sealing;
      const newText = sealed ? request.body.contentSealed : request.body.content;
      if (sealed && request.body.content !== undefined && request.body.contentSealed === undefined) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (!sealed && (await plainFormRefused(app.db, post.initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (!newText || (sealed ? request.body.content !== undefined : request.body.contentSealed !== undefined)) {
        reply.code(400);
        return { error: sealed ? 'sealed_text_required' : 'content_required' };
      }
      if (!sealed && (request.body.mentions !== undefined || request.body.frankingTag !== undefined || request.body.authorKey !== undefined)) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      if (sealed && request.body.frankingTag === undefined) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (sealed) {
        const { rows: [authored] } = await app.db.query<{ author_participant_id: string | null; author_type: string }>(
          'select author_participant_id, author_type from posts where id = $1',
          [postId],
        );
        const keyRefusal = await authorKeyRefusal(authored?.author_type === 'participant' ? authored.author_participant_id : null, request.body.authorKey);
        if (keyRefusal) {
          reply.code(keyRefusal === 'author_key_not_allowed' ? 400 : 409);
          return { error: keyRefusal };
        }
        if (await sealedUnderOldKey(app.db, post.initiativeId, post.audience, [request.body.contentSealed])) {
          reply.code(409);
          return { error: KEY_NOT_NEWEST };
        }
      }
      if (await isInitiativeFrozen(app.db, post.initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const isEventRecord = post.strikeEvent !== null || post.meetingEvent !== null || post.testEvent !== null;
      const editableRecord = isEventRecord && !post.automated && (await isLead(app.db, auth, post.initiativeId));
      if (!editableRecord && (post.automated || post.strikeEvent || post.meetingEvent || post.testEvent)) {
        reply.code(400);
        return { error: 'not_editable' };
      }
      const { actorParticipantId, actorRecorded } = await getPostAttribution(app.db, postId, app.keyManager);
      if (!editableRecord && auth.role === 'organizer') {
        if (post.authorType !== 'organizer' || actorRecorded) {
          reply.code(403);
          return { error: 'not_your_post' };
        }
        if (
          post.authorParticipantId !== null &&
          post.authorParticipantId !== (await memberParticipantId(app.db, auth, post.initiativeId))
        ) {
          reply.code(403);
          return { error: 'not_your_post' };
        }
        if (await isPublishingBlocked(app.db, auth, post.initiativeId)) {
          reply.code(403);
          return { error: 'chat_disabled' };
        }
      } else if (!editableRecord && auth.role === 'participant') {
        if (post.authorType !== 'participant' || post.authorParticipantId !== auth.subjectId) {
          reply.code(403);
          return { error: 'not_your_post' };
        }
        if (!(await getParticipantCanPost(app.db, auth.subjectId))) {
          reply.code(403);
          return { error: 'chat_disabled' };
        }
      } else if (!editableRecord) {
        reply.code(403);
        return { error: 'forbidden' };
      }
      if (post.type !== 'update') {
        reply.code(400);
        return { error: 'not_editable' };
      }
      // Under the group's lock the edit checks the mute, the caller's standing and that nobody saved in
      // between. The new text is broadcast to the post's channel only.
      const updated = await mutateUnlessInitiativeFrozen(app.db, post.initiativeId, async (client) => {
        if (await isPublishingBlocked(client, auth, post.initiativeId)) return { refused: 'chat_disabled' } as const;
        if (!editableRecord && auth.role === 'organizer' && !(await organizerCredentialStillLive(client, auth, post.initiativeId))) {
          return { refused: 'session_superseded' } as const;
        }
        if (editableRecord && !(await isLead(client, auth, post.initiativeId))) {
          return { refused: 'not_your_post' } as const;
        }
        const nowAttributed = await getPostAttribution(client, postId, app.keyManager);
        if (nowAttributed.actorRecorded !== actorRecorded || nowAttributed.actorParticipantId !== actorParticipantId) {
          return { refused: 'not_your_post' } as const;
        }
        const expectedEditedAt = request.body.expectedEditedAt ?? null;
        const now = await currentEditedAt(client, postId, app.keyManager);
        if (!now.readable || now.editedAt !== expectedEditedAt) {
          return { refused: 'edit_conflict' } as const;
        }
        const nowSealed = await isPostTextSealed(client, postId, app.keyManager);
        if (nowSealed === null || (!sealing && nowSealed !== sealed)) {
          return { refused: 'update_required' } as const;
        }
        if (sealing) {
          const { rows: [replying] } = await client.query<{ reply_to_post_id: string | null }>('select reply_to_post_id from posts where id = $1', [postId]);
          if ((replying?.reply_to_post_id ?? '') !== request.body.sealedParent) return { refused: 'update_required' } as const;
        }
        const editorId = await memberParticipantId(client, auth, post.initiativeId);
        return updatePostContent(client, postId, newText, app.keyManager, editorId, sealed, sentMentionHandles(request.body.mentions), request.body.frankingTag, request.body.authorKey);
      });
      if (updated === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (updated && 'refused' in updated) {
        reply.code(updated.refused === 'edit_conflict' || updated.refused === 'update_required' ? 409 : 403);
        return { error: updated.refused };
      }
      if (!updated) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const wirePost = toWirePost(updated);
      await publishCommitted(app.redis, app.log, post.initiativeId, { type: 'post_updated', post: wirePost }, audienceForPost(post.audience), 'post edit');
      return wirePost;
    },
  );

  // Agreeing counts for any member, the organizer included, never on one's own post or while muted. The
  // new count goes to the post's channel, in a small group after a random delay.
  async function setAgreement(
    request: { auth?: { role?: string; initiativeId?: string; subjectId?: string }; params: { postId: string } },
    reply: { code(status: number): void },
    agreed: boolean,
  ) {
    const auth = request.auth;
    const { postId } = request.params;
    const post = await visiblePost(auth, postId);
    if (!post || !auth) {
      reply.code(404);
      return { error: 'post_not_found' };
    }
    if (post.type === 'poll') {
      reply.code(400);
      return { error: 'not_agreeable' };
    }

    const memberId = await memberParticipantId(app.db, auth, post.initiativeId);
    if (memberId !== null) {
      const ownPost =
        post.authorParticipantId === memberId ||
        (post.authorType === 'organizer' && post.authorParticipantId === null && auth.role === 'organizer');
      if (ownPost) {
        reply.code(403);
        return { error: 'cannot_agree_own_post' };
      }
      if (!(await getParticipantCanPost(app.db, memberId))) {
        reply.code(403);
        return { error: 'chat_disabled' };
      }
      const subjectId = memberId;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, post.initiativeId, (client) =>
        agreed ? addAgreement(client, postId, subjectId, app.keyManager) : removeAgreement(client, postId, subjectId, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const [count, participants] = await Promise.all([
        countAgreements(app.db, postId),
        countParticipants(app.db, post.initiativeId),
      ]);
      const tallyAudience = audienceForPost(post.audience);
      if (participants >= SMALL_GROUP_THRESHOLD) {
        await publishCommitted(app.redis, app.log, post.initiativeId, { type: 'post_agreement_updated', postId, count }, tallyAudience, 'agreement');
      } else {
        app.realtimeCountThrottle.schedule(`${post.initiativeId}:agree:${postId}`, async () => {
          const latest = await countAgreements(app.db, postId);
          await publishRealtimeEvent(app.redis, post.initiativeId, { type: 'post_agreement_updated', postId, count: latest }, tallyAudience);
        });
      }
      return { count, iAgreed: agreed };
    }

    reply.code(403);
    return { error: 'forbidden' };
  }

  // Endorsing is one shared flag that any of the organizers may set on a member's post, never on a post by
  // one of the organizers. Refused while muted or frozen, checked again under the group's lock, and
  // announced only to the post's own audience.
  async function setEndorsement(
    request: { auth?: MemberAuth; params: { postId: string } },
    reply: { code(status: number): void },
    endorsed: boolean,
  ) {
    const auth = request.auth;
    const { postId } = request.params;
    const initiativeId = auth?.initiativeId;
    if (!initiativeId) {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const refusal = await leadWriteRefusal(app.db, auth, initiativeId);
    if (refusal) {
      reply.code(403);
      return { error: refusal };
    }
    const post = await findPostById(app.db, postId, app.keyManager, { includeWithheld: false });
    if (!post || post.initiativeId !== initiativeId) {
      reply.code(404);
      return { error: 'post_not_found' };
    }
    if (post.type === 'poll') {
      reply.code(400);
      return { error: 'not_agreeable' };
    }
    if (post.authorType === 'organizer' || post.authorIsCoOrganizer) {
      reply.code(403);
      return { error: 'cannot_endorse_a_lead' };
    }
    const outcome = await mutateUnlessInitiativeFrozen(app.db, post.initiativeId, async (client) => {
      const stillAllowed = await leadWriteRefusal(client, auth, post.initiativeId);
      if (stillAllowed) return { refused: stillAllowed } as const;
      if (endorsed && post.authorParticipantId && (await isParticipantLead(client, post.authorParticipantId))) {
        return { refused: 'cannot_endorse_a_lead' } as const;
      }
      return setOrganizerAgreed(client, postId, endorsed, app.keyManager);
    });
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (outcome && typeof outcome === 'object' && 'refused' in outcome) {
      reply.code(403);
      return { error: outcome.refused };
    }
    await publishCommitted(
      app.redis,
      app.log,
      post.initiativeId,
      { type: 'post_organizer_agreement_updated', postId, organizerAgreed: endorsed },
      audienceForPost(post.audience),
      'endorsement',
    );
    return { organizerAgreed: endorsed };
  }

  app.post<{ Params: { postId: string } }>(
    '/posts/:postId/endorse',
    { preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => setEndorsement(request, reply, true),
  );

  app.post<{ Params: { postId: string } }>(
    '/posts/:postId/unendorse',
    { preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => setEndorsement(request, reply, false),
  );

  app.post<{ Params: { postId: string } }>(
    '/posts/:postId/agree',
    { preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => setAgreement(request, reply, true),
  );

  app.post<{ Params: { postId: string } }>(
    '/posts/:postId/unagree',
    { preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => setAgreement(request, reply, false),
  );

  // Any of the organizers may turn a member's posting off or on, naming them by handle. Standing is read
  // again under the group's lock, and nothing changes while the group is frozen.
  async function moderateChat(
    request: { auth?: { role?: string; initiativeId?: string }; params: { id: string }; body: ModerateBody },
    reply: { code(status: number): void },
    canPost: boolean,
  ) {
    const { id: initiativeId } = request.params;
    if (!(await isLead(app.db, request.auth, initiativeId))) {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
      return setParticipantCanPostByHandle(client, initiativeId, request.body.handle, canPost);
    });
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (outcome === 'revoked') {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    if (!outcome) {
      reply.code(404);
      return { error: 'participant_not_found' };
    }
    await publishSelfChanged(app.redis, app.log, outcome, canPost ? 'an unmute' : 'a mute', app.db);
    await publishCommitted(app.redis, app.log, initiativeId, { type: 'team_changed' }, 'lead', canPost ? 'an unmute' : 'a mute');
    return { handle: request.body.handle, canPost };
  }

  app.post<{ Body: ModerateBody; Params: { id: string } }>(
    '/initiatives/:id/chat/mute',
    { schema: moderateSchema, preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => moderateChat(request, reply, false),
  );

  app.post<{ Body: ModerateBody; Params: { id: string } }>(
    '/initiatives/:id/chat/unmute',
    { schema: moderateSchema, preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => moderateChat(request, reply, true),
  );

  // The references note, served only to the member it is about. Asking about the room needs organizer
  // standing, and about the Verified chat, being one of its readers. Dismissing moves only one's own mark.
  function referenceChannelAudience(channel: string | undefined): PostAudience {
    return channel === 'room' ? 'leads' : channel === 'verified' ? 'verified' : 'all';
  }

  async function referenceChannelRefusal(auth: MemberAuth | undefined, initiativeId: string, audience: PostAudience): Promise<string | null> {
    if (audience === 'leads') return (await isLead(app.db, auth, initiativeId)) ? null : 'not_a_lead';
    if (audience === 'verified') {
      return (await canReadVerified(app.db, app.keyManager, auth, initiativeId)) ? null : 'not_verified';
    }
    return null;
  }

  app.get<{ Params: { id: string }; Querystring: { channel?: string } }>(
    '/initiatives/:id/references',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const audience = referenceChannelAudience(request.query.channel);
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const refusal = await referenceChannelRefusal(request.auth, initiativeId, audience);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const isMainOrganizer = request.auth?.role === 'organizer';
      const since = await readReferenceMark(app.db, participantId, audience, app.keyManager);
      const { entries, total } = await listReferences(app.db, {
        initiativeId,
        participantId,
        isMainOrganizer,
        audience,
        since,
      });
      return { entries, total, dismissedAt: since ? since.toISOString() : null };
    },
  );

  app.post<{ Params: { id: string }; Body: { channel?: string } }>(
    '/initiatives/:id/references/dismiss',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { channel: { type: 'string', enum: ['feed', 'room', 'verified'] } },
        },
      },
      preHandler: [requireAuth(config), referenceWriteRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const audience = referenceChannelAudience(request.body?.channel);
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const refusal = await referenceChannelRefusal(request.auth, initiativeId, audience);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      await dismissReferences(app.db, participantId, audience, app.keyManager);
      return { entries: [], total: 0 };
    },
  );
}
