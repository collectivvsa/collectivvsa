// Re-sealing plain conversations between members and the organizing team, by an organizing-team app. A
// member's conversation stays plain while they have no key pair, since the sealed form is sealed to them
// too.
import { writtenAfterSealing } from './sealedSince.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { FRANKING_VALUE, SEALED_TEXT, frankingMatches, sealedUnderOldKey } from '../posts/sealedText.js';
import { TEAM_SEALED_TEXT, teamSealedEpoch } from '../teamKeys/sealed.js';
import { newestTeamEpoch } from '../teamKeys/repository.js';
import { MAX_TEAM_MESSAGE, MEETING_WHERE_MAX } from '../noShortcuts/routes.js';
import { sealedLengthFor } from './routes.js';
import { answerLink, answerLinkKey } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;
interface Keys {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

async function groupPeople(db: Queryable, km: Keys, initiativeId: string) {
  const { rows } = await db.query<{ id: string; handle: string; public_key: string | null; content_dek_ref: string }>(
    `select p.id, p.handle, p.public_key, i.content_dek_ref
       from participants p join initiatives i on i.id = p.initiative_id where p.initiative_id = $1`,
    [initiativeId],
  );
  const byId = new Map(rows.map((p) => [p.id, { handle: p.handle, public_key: p.public_key }]));
  const byLink = new Map<string, string>();
  if (rows.length) {
    const key = await answerLinkKey(km, rows[0]!.content_dek_ref);
    for (const p of rows) byLink.set(answerLink(key, 'team', '', p.id), p.id);
  }
  return {
    byId,
    ownerOf: (r: { member_id: string | null; member_link: string | null }) => r.member_id ?? (r.member_link ? byLink.get(r.member_link) ?? null : null),
    keyedIds: rows.filter((p) => p.public_key !== null).map((p) => p.id),
    keyedLinks: [...byLink].filter(([, id]) => byId.get(id)?.public_key).map(([link]) => link),
  };
}

const keyedThread = (ids: number, links: number) =>
  `((m.member_link is null and m.member_id = any($${ids}::uuid[])) or m.member_link = any($${links}::text[]))`;

const TEAM_PAGE = 200;
const BATCH = 25;
const INNER_MAX = sealedLengthFor(MAX_TEAM_MESSAGE);
const ENVELOPE_MAX = 4 * INNER_MAX;

type Cursor = { createdAt: string; id: string };

export interface PlainTeamMessageForHistory {
  id: string;
  thread: string;
  author: string;
  memberPublicKey: string | null;
  text: string;
  where: string | null;
  createdAt: string;
  digest: string;
}

const teamDigest = (id: string, text: string, where: string | null) =>
  createHash('sha256').update(JSON.stringify([id, text, where]), 'utf8').digest('base64url');

// Lists plain messages a page at a time, leaving out messages sharing a count, invitations whose place is
// already sealed, and rows that will not open.
export async function plainTeamMessagesForHistory(
  db: Queryable,
  initiativeId: string,
  km: Keys,
  opts: { id?: string; after?: Cursor | null; before?: string | null } = {},
): Promise<{ items: PlainTeamMessageForHistory[]; next: Cursor | null }> {
  const people = await groupPeople(db, km, initiativeId);
  const params: unknown[] = [initiativeId, TEAM_PAGE, people.keyedIds, people.keyedLinks];
  let filter = '';
  if (opts.id) {
    params.push(opts.id);
    filter += ` and m.id = $${params.length}`;
  }
  if (opts.after) {
    params.push(opts.after.createdAt, opts.after.id);
    filter += ` and (m.created_at > $${params.length - 1}::timestamptz or (m.created_at = $${params.length - 1}::timestamptz and m.id > $${params.length}))`;
  }
  if (opts.before) {
    params.push(opts.before);
    filter += ` and m.created_at < $${params.length}::timestamptz`;
  }
  const { rows: page } = await db.query<{
    id: string; created_at: Date; created_at_us: string; body_enc: Buffer; meeting_enc: Buffer | null;
    author_id: string | null; member_id: string | null; member_link: string | null; content_dek_ref: string;
  }>(
    `select m.id, m.created_at, to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_us,
            m.body_enc, m.meeting_enc, m.author_id, m.member_id, m.member_link, i.content_dek_ref
       from team_messages m join initiatives i on i.id = m.initiative_id
      where m.initiative_id = $1 and not m.body_sealed and m.trust_share_enc is null and ${keyedThread(3, 4)}${filter}
      order by m.created_at, m.id limit $2`,
    params,
  );
  const rows = page.flatMap((r) => {
    const member = people.byId.get(people.ownerOf(r) ?? '');
    const author = people.byId.get(r.author_id ?? people.ownerOf(r) ?? '');
    return member?.public_key && author
      ? [{ ...r, author_handle: author.handle, member_handle: member.handle, member_public_key: member.public_key }]
      : [];
  });
  const items: PlainTeamMessageForHistory[] = [];
  for (const r of rows) {
    const text = await km.unwrapDek(r.content_dek_ref, r.body_enc).catch(() => null);
    if (text === null) continue;
    const meeting = r.meeting_enc
      ? await km.unwrapDek(r.content_dek_ref, r.meeting_enc).then((raw) => JSON.parse(raw) as { where: string; whereSealed?: true }).catch(() => null)
      : null;
    if (r.meeting_enc && !meeting) continue;
    if (meeting?.whereSealed) continue;
    const where = meeting ? meeting.where : null;
    items.push({
      id: r.id, thread: r.member_handle, author: r.author_handle, memberPublicKey: r.member_public_key, text, where,
      createdAt: r.created_at.toISOString(), digest: teamDigest(r.id, text, where),
    });
  }
  const last = page.at(-1);
  return { items, next: last && page.length === TEAM_PAGE ? { createdAt: last.created_at_us, id: last.id } : null };
}

async function sealableTeamMessages(db: Queryable, initiativeId: string, km: Keys, before: string | null): Promise<number> {
  const people = await groupPeople(db, km, initiativeId);
  const { rows } = await db.query<{ meeting_enc: Buffer | null; content_dek_ref: string }>(
    `select m.meeting_enc, i.content_dek_ref
       from team_messages m join initiatives i on i.id = m.initiative_id
      where m.initiative_id = $1 and not m.body_sealed and m.trust_share_enc is null and ${keyedThread(3, 4)}
        and ($2::timestamptz is null or m.created_at < $2::timestamptz)`,
    [initiativeId, before, people.keyedIds, people.keyedLinks],
  );
  let n = 0;
  for (const r of rows) {
    if (!r.meeting_enc) {
      n += 1;
      continue;
    }
    const meeting = await km.unwrapDek(r.content_dek_ref, r.meeting_enc).then((raw) => JSON.parse(raw) as { whereSealed?: true }).catch(() => null);
    if (meeting && !meeting.whereSealed) n += 1;
  }
  return n;
}

const pageSchema = {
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

interface SealedTeamItem { id: string; digest: string; bodySealed: string; inner: string; frankingTag: string; frankingKey: string; whereSealed?: string }
type Skip = 'not_plain' | 'changed' | 'malformed' | 'key_not_newest' | 'tag_mismatch' | 'after_sealing';

export async function registerHistoryTeamRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-team-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-team-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const gate = async (auth: Parameters<typeof isLead>[1], initiativeId: string): Promise<{ status: number; error: string } | null> => {
    if (!auth || auth.initiativeId !== initiativeId || !(await isLead(app.db, auth, initiativeId))) return { status: 404, error: 'not_found' };
    return null;
  };

  app.get<{ Params: { id: string }; Querystring: { afterAt?: string; afterId?: string; before?: string } }>(
    '/initiatives/:id/history/team',
    { schema: pageSchema, preHandler: [requireAuth(config), readRateLimit] },
    async (request, reply) => {
      const refused = await gate(request.auth, request.params.id);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const { afterAt, afterId, before } = request.query;
      const after = afterAt && afterId ? { createdAt: afterAt, id: afterId } : null;
      const page = await plainTeamMessagesForHistory(app.db, request.params.id, km, { after, before: before ?? null });
      return after ? page : { ...page, remaining: await sealableTeamMessages(app.db, request.params.id, km, before ?? null) };
    },
  );

  const teamSealed = { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: ENVELOPE_MAX } as const;
  // Checks each message under the group's row lock: still plain, written before the server's moment, the
  // same digest, a place only for a meeting, envelopes under the newest team key and the words under the
  // newest group key.
  app.post<{ Params: { id: string }; Body: { items: SealedTeamItem[] } }>(
    '/initiatives/:id/history/team',
    {
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              maxItems: BATCH,
              items: {
                type: 'object',
                required: ['id', 'digest', 'bodySealed', 'inner', 'frankingTag', 'frankingKey'],
                additionalProperties: false,
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
                  bodySealed: teamSealed,
                  inner: { type: 'string', pattern: SEALED_TEXT, maxLength: INNER_MAX },
                  frankingTag: { type: 'string', pattern: FRANKING_VALUE },
                  frankingKey: { type: 'string', pattern: FRANKING_VALUE },
                  whereSealed: { ...teamSealed, maxLength: 4 * sealedLengthFor(MEETING_WHERE_MAX) },
                },
              },
            },
          },
        },
      },
      preHandler: [requireAuth(config), sealRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refused = await gate(request.auth, initiativeId);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const writer = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (writer) {
        reply.code(403);
        return { error: writer };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        const newestTeam = await newestTeamEpoch(client, initiativeId);
        const { rows } = await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId]);
        const dek = rows[0]!.content_dek_ref;
        const sealed: string[] = [];
        const skipped: Array<{ id: string; reason: Skip }> = [];
        for (const sent of request.body.items) {
          const now = (await plainTeamMessagesForHistory(client, initiativeId, km, { id: sent.id })).items[0];
          if (!now) {
            skipped.push({ id: sent.id, reason: 'not_plain' });
            continue;
          }
          if (writtenAfterSealing(config, now.createdAt)) {
            skipped.push({ id: sent.id, reason: 'after_sealing' });
            continue;
          }
          if (now.digest !== sent.digest) {
            skipped.push({ id: sent.id, reason: 'changed' });
            continue;
          }
          if ((now.where !== null) !== (sent.whereSealed !== undefined)) {
            skipped.push({ id: sent.id, reason: 'malformed' });
            continue;
          }
          const envelopes = [sent.bodySealed, ...(sent.whereSealed !== undefined ? [sent.whereSealed] : [])];
          if (newestTeam === null || envelopes.some((e) => teamSealedEpoch(e) !== newestTeam) || (await sealedUnderOldKey(client, initiativeId, 'all', [sent.inner]))) {
            skipped.push({ id: sent.id, reason: 'key_not_newest' });
            continue;
          }
          // The franking tag over the plain words held must match, bound to the writer, the member's
          // conversation and the message's date as history.
          const tagged = frankingMatches({
            context: { initiativeId, purpose: 'team-message', channel: 'all', author: `@${now.author}`, place: now.thread, history: now.createdAt },
            sealed: sent.inner,
            tag: sent.frankingTag,
            text: now.text,
            frankingKey: sent.frankingKey,
          });
          if (!tagged) {
            skipped.push({ id: sent.id, reason: 'tag_mismatch' });
            continue;
          }
          // Then the sealed form replaces the words, and the tag is kept, encrypted with the group's
          // content key.
          await client.query('update team_messages set body_enc = $2, body_sealed = true, franking_tag_enc = $3 where id = $1', [
            sent.id, await km.wrapDek(dek, sent.bodySealed), await km.wrapDek(dek, sent.frankingTag),
          ]);
          if (sent.whereSealed !== undefined) {
            const { rows: m } = await client.query<{ meeting_enc: Buffer }>('select meeting_enc from team_messages where id = $1', [sent.id]);
            const meeting = JSON.parse(await km.unwrapDek(dek, m[0]!.meeting_enc)) as Record<string, unknown>;
            await client.query('update team_messages set meeting_enc = $2 where id = $1', [
              sent.id, await km.wrapDek(dek, JSON.stringify({ ...meeting, where: sent.whereSealed, whereSealed: true })),
            ]);
          }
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
