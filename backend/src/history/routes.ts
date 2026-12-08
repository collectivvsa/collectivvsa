// Re-sealing a group's plain posts, done by the app of the organizer or a co-organizer, which holds the
// channel keys. The server lists plain posts to them and replaces one only after checking it against the
// text it holds.
import { writtenAfterSealing } from './sealedSince.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { MEETING_WHERE_MAX } from '../noShortcuts/routes.js';
import {
  plainPostForHistory,
  plainPostsForHistory,
  sealPostForHistory,
  type PlainPostForHistory,
} from '../posts/repository.js';
import { FRANKING_VALUE, PLAIN_LIMITS, SEALED_TEXT, frankingMatches, keyFingerprint, sealedUnderOldKey } from '../posts/sealedText.js';

const PAGE = 25;
const SCAN = 200;
export const sealedLengthFor = (codePoints: number): number =>
  'e2.123456789.'.length + 16 + 1 + Math.ceil(((32 + 1 + 36 + 4 * codePoints + 16) * 4) / 3);
export const PLAIN_MAX = { content: PLAIN_LIMITS.post, question: PLAIN_LIMITS.pollQuestion, option: PLAIN_LIMITS.pollOption, where: MEETING_WHERE_MAX } as const;
export const HISTORY_SEALED_MAX = sealedLengthFor(PLAIN_MAX.content);

const afterSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      afterAt: { type: 'string', format: 'date-time', maxLength: 40 },
      afterId: { type: 'string', format: 'uuid' },
      before: { type: 'string', format: 'date-time', maxLength: 40 },
    },
  },
} as const;
const beforeSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: { before: { type: 'string', format: 'date-time', maxLength: 40 } },
  },
} as const;

const sealedText = { type: 'string', pattern: SEALED_TEXT, maxLength: HISTORY_SEALED_MAX } as const;
const franked = {
  type: 'object',
  required: ['sealed', 'frankingKey', 'frankingTag'],
  additionalProperties: false,
  properties: { sealed: sealedText, frankingKey: { type: 'string', pattern: FRANKING_VALUE }, frankingTag: { type: 'string', pattern: FRANKING_VALUE } },
} as const;
const sealSchema = {
  body: {
    type: 'object',
    required: ['items'],
    additionalProperties: false,
    properties: {
      items: {
        type: 'array',
        maxItems: PAGE,
        items: {
          type: 'object',
          required: ['id', 'digest'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            content: franked,
            question: franked,
            options: { type: 'array', items: franked, maxItems: 20 },
            where: sealedText,
          },
        },
      },
    },
  },
} as const;

type Franked = { sealed: string; frankingKey: string; frankingTag: string };
interface SealedItem {
  id: string;
  digest: string;
  content?: Franked;
  question?: Franked;
  options?: Franked[];
  where?: string;
}

type Skip = 'not_plain' | 'changed' | 'waiting' | 'malformed' | 'key_not_newest' | 'tag_mismatch' | 'after_sealing';

const channelOf = (audience: PlainPostForHistory['audience']): 'all' | 'leads' | 'verified' => audience;
const authorOf = (item: PlainPostForHistory) => (item.authorType === 'organizer' ? 'organizer' : `@${item.authorHandle ?? ''}~${item.authorKey ?? ''}`);

function shapeRefusal(item: PlainPostForHistory, sent: SealedItem): boolean {
  const fits = (sealed: string | undefined, codePoints: number) => sealed === undefined || sealed.length <= sealedLengthFor(codePoints);
  const sized = fits(sent.content?.sealed, PLAIN_MAX.content) && fits(sent.question?.sealed, PLAIN_MAX.question)
    && (sent.options ?? []).every((o) => fits(o.sealed, PLAIN_MAX.option)) && fits(sent.where, PLAIN_MAX.where);
  if (!sized) return true;
  const has = { content: !!sent.content, question: !!sent.question, options: !!sent.options, where: sent.where !== undefined };
  switch (item.kind) {
    case 'message':
      return !(has.content && !has.question && !has.options && !has.where);
    case 'room-meeting':
      return !(has.content && has.where && !has.question && !has.options);
    case 'poll':
    case 'closed-poll':
      return !(has.question && has.options && !has.content && !has.where && sent.options!.length === item.options!.length);
  }
}

export async function registerHistoryRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Only the organizer and accepted co-organizers of this group pass. Anyone else is answered 404.
  async function teamGate(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<boolean> {
    if (!request.auth || request.auth.initiativeId !== request.params.id || !(await isLead(app.db, request.auth, request.params.id))) {
      reply.code(404).send({ error: 'not_found' });
      return false;
    }
    return true;
  }

  // A page of the group's plain posts, oldest first, each with its words and a SHA-256 digest of them,
  // and when the app names a moment, only those written before it.
  app.get<{ Params: { id: string }; Querystring: { afterAt?: string; afterId?: string; before?: string } }>(
    '/initiatives/:id/history',
    { schema: afterSchema, preHandler: [requireAuth(config), readRateLimit] },
    async (request, reply) => {
      if (!(await teamGate(request, reply))) return reply;
      const { afterAt, afterId, before } = request.query;
      const page = await plainPostsForHistory(app.db, request.params.id, km, keyFingerprint, {
        after: afterAt && afterId ? { createdAt: afterAt, id: afterId } : null,
        limit: PAGE,
        scan: SCAN,
        before: before ?? null,
      });
      return { items: page.items, waiting: page.waiting, next: page.next };
    },
  );

  // How many plain posts are left, without their words.
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>('/initiatives/:id/history/count', { schema: beforeSchema, preHandler: [requireAuth(config), readRateLimit] }, async (request, reply) => {
    if (!(await teamGate(request, reply))) return reply;
    let remaining = 0;
    let waiting = 0;
    let after: { createdAt: string; id: string } | null = null;
    for (;;) {
      const page = await plainPostsForHistory(app.db, request.params.id, km, keyFingerprint, { after, limit: Number.MAX_SAFE_INTEGER, scan: SCAN, before: request.query.before ?? null });
      remaining += page.items.length;
      waiting += page.waiting;
      if (!page.next) break;
      after = page.next;
    }
    return { remaining, waiting };
  });

  // Replaces plain posts with their sealed form. Refused to a muted organizer or co-organizer, to one who
  // lost that standing, and while the group is frozen, under a legal hold or closing. Checked under the
  // group's row lock.
  app.post<{ Params: { id: string }; Body: { items: SealedItem[] } }>(
    '/initiatives/:id/history',
    { schema: sealSchema, preHandler: [requireAuth(config), sealRateLimit] },
    async (request, reply) => {
      if (!(await teamGate(request, reply))) return reply;
      const initiativeId = request.params.id;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        const sealed: string[] = [];
        const skipped: Array<{ id: string; reason: Skip }> = [];
        for (const sent of request.body.items) {
          // A post is taken only while it is still plain: in this group, read with its row locked, not
          // withheld, with no attachment, not one of the app's own announcements, and not sealed already.
          const found = await plainPostForHistory(client, initiativeId, sent.id, km, keyFingerprint);
          if (!found) {
            skipped.push({ id: sent.id, reason: 'not_plain' });
            continue;
          }
          if ('waiting' in found) {
            skipped.push({ id: sent.id, reason: 'waiting' });
            continue;
          }
          const item = found.item;
          // It must have been written before the server's moment, and its digest must match the plain text
          // held now, so an edit made since the app read it is never overwritten.
          if (writtenAfterSealing(config, item.createdAt)) {
            skipped.push({ id: sent.id, reason: 'after_sealing' });
            continue;
          }
          if (item.digest !== sent.digest) {
            skipped.push({ id: sent.id, reason: 'changed' });
            continue;
          }
          // It must carry exactly the parts its kind has, each within the length its plain limit allows
          // once sealed, and each under the newest key of the post's channel.
          if (shapeRefusal(item, sent)) {
            skipped.push({ id: sent.id, reason: 'malformed' });
            continue;
          }
          const channel = channelOf(item.audience);
          const texts = [sent.content?.sealed, sent.question?.sealed, ...(sent.options ?? []).map((o) => o.sealed), sent.where];
          if (await sealedUnderOldKey(client, initiativeId, channel, texts)) {
            skipped.push({ id: sent.id, reason: 'key_not_newest' });
            continue;
          }
          // The franking tag, made with the key the app discloses, must match the plain words held, bound
          // to the group, the channel, the author and the post's date as history. Each poll option is
          // checked in its own place.
          const franking = sent.content ?? sent.question!;
          const tagged = frankingMatches({
            context: { initiativeId, purpose: sent.content ? 'post' : 'poll-question', channel, author: authorOf(item), history: item.createdAt },
            sealed: franking.sealed,
            tag: franking.frankingTag,
            text: sent.content ? item.content! : item.question!,
            frankingKey: franking.frankingKey,
          });
          const optionsTagged = (sent.options ?? []).every((o, i) =>
            frankingMatches({
              context: { initiativeId, purpose: 'poll-option', channel, author: authorOf(item), place: String(i), history: item.createdAt },
              sealed: o.sealed,
              tag: o.frankingTag,
              text: item.options![i]!,
              frankingKey: o.frankingKey,
            }),
          );
          if (!tagged || !optionsTagged) {
            skipped.push({ id: sent.id, reason: 'tag_mismatch' });
            continue;
          }
          // Only then are the words replaced and marked as history, with the tag and the writer's key
          // fingerprint kept. No edited time is written.
          await sealPostForHistory(client, sent.id, km, {
            kind: item.kind,
            ...(sent.content ? { content: sent.content.sealed } : {}),
            ...(sent.question ? { question: sent.question.sealed } : {}),
            ...(sent.options ? { options: sent.options.map((o) => o.sealed), optionTags: sent.options.map((o) => o.frankingTag) } : {}),
            ...(sent.where !== undefined ? { where: sent.where } : {}),
            frankingTag: franking.frankingTag,
            authorKey: item.authorKey,
          });
          sealed.push(sent.id);
        }
        return { sealed, skipped };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return outcome;
    },
  );
}
