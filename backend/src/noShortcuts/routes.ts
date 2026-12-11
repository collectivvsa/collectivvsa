// The organizing features members use: stepping forward, areas, the conversation with the organizing team
// and its private meetings, naming someone a member would go to, and identity verified in person. Standing
// on the organizing team is read from the database on each request.
import { publishCommitted, publishDisconnectSubject } from '../realtime/publish.js';
import { enqueueMemberNotice } from '../notifications/queue.js';
import { adoptLegacyTeamThread, teamThreadLink, teamThreadOwners } from '../participants/answerLink.js';
import { readMarkerState } from '../participants/readMarkers.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal, memberWriteRefusal } from '../auth/lead.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { markTeamThreadRead } from '../participants/repository.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import {
  COVERAGE_BUILDINGS,
  mutateUnlessInitiativeFrozen,
  readInitiativeAreaSettings,
  readInitiativeAreas,
  updateInitiativeAreas,
  type CoverageBuilding,
  type InitiativeArea,
} from '../initiatives/repository.js';
import { computeUsernameHashDigest, decryptUsername, sealedNameOf, type SealedName, USERNAME_HASH_PATTERN } from '../participants/username.js';
import { hasVisiblePost } from '../posts/visibility.js';
import { SEALED_AREA_NAME_MAX, SEALED_TEXT, KEY_NOT_NEWEST, sealedUnderOldKey } from '../posts/sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import { DEFAULT_AVATAR } from '../avatars.js';
import { DAY_MS, epochAt } from '../vouch/epoch.js';
import {
  contentDekRef,
  isLadderLevel,
  isVerifiedMeta,
  LADDER_LEVELS,
  membersWithMeta,
  readOwnMeta,
  shownArea,
  shownLevel,
  msUntilNextTotals,
  totalsAsOf,
  withArea,
  withLevel,
  writeOwnMeta,
  type LadderLevel,
  type NoShortcutsKeyManager,
} from './common.js';
import { memberDigest, pairDigest, trustKey } from './trust.js';
import { policyDescribesNoShortcuts } from './policy.js';
import { TEAM_SEALED_MAX, TEAM_SEALED_TEXT, teamSealedEpoch } from '../teamKeys/sealed.js';
import { newestTeamEpoch } from '../teamKeys/repository.js';
import { teamCanWriteOf } from '../teamKeys/canWrite.js';
import { makeVerifiedRenewalDue } from '../verifiedKeys/repository.js';

export const COVERAGE_FLOOR = 5;
export const MAX_AREAS = 20;
export const MAX_AREA_NAME = 60;
export const MAX_AREA_ESTIMATE = 100000;
export const MAX_TEAM_MESSAGE = 2000;
export const TEAM_THREAD_PAGE = 100;
export const TEAM_THREADS_LISTED = 200;
export const TRUST_DAYS = 30;
export const TRUST_FLOOR = 2;
export const TRUST_MAX = 50;
export const TEAM_NAMED_FLOOR = 5;

const ladderSchema = {
  body: {
    type: 'object',
    required: ['level'],
    additionalProperties: false,
    properties: { level: { type: 'integer', minimum: 0, maximum: 3 }, confirmed: { type: 'boolean' } },
  },
} as const;
const areasSchema = {
  body: {
    type: 'object',
    required: ['areas'],
    additionalProperties: false,
    properties: {
      areas: {
        type: 'array',
        maxItems: MAX_AREAS,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', maxLength: 64 },
            name: { type: 'string', minLength: 1, maxLength: MAX_AREA_NAME },
            nameSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_AREA_NAME_MAX },
            estimate: { type: ['integer', 'null'], minimum: 1, maximum: MAX_AREA_ESTIMATE },
          },
        },
      },
      building: { type: 'string', enum: [...COVERAGE_BUILDINGS] },
    },
  },
} as const;
const myAreaSchema = {
  body: {
    type: 'object',
    required: ['areaId'],
    additionalProperties: false,
    properties: { areaId: { type: ['string', 'null'], maxLength: 64 } },
  },
} as const;
const bodySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      body: { type: 'string', minLength: 1, maxLength: MAX_TEAM_MESSAGE },
      bodySealed: { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: TEAM_SEALED_MAX },
    },
  },
} as const;
type MessageBody = { body?: string; bodySealed?: string };
const trustSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 64 },
      nameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
      handle: { type: 'string', pattern: '^[2-9a-hjkmnp-z]{8}$' },
    },
  },
} as const;

type TrustNaming = { nameHash: string; handle?: string };

async function displayName(km: NoShortcutsKeyManager, dekRef: string, usernameEnc: Buffer | null, handle: string): Promise<string> {
  return (await decryptUsername(km, dekRef, usernameEnc)) ?? handle;
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

export type MeetingMode = 'in_person' | 'virtual';
export interface StoredMeeting {
  at: string;
  mode: MeetingMode;
  where: string;
  whereSealed?: true;
  rsvp: 'yes' | 'no' | null;
  heldAt: string | null;
}
export const MEETING_WHERE_MAX = 300;
export const MEETING_DAYS_AHEAD = 90;
export const MEETING_REMINDER_DAYS = 7;

const meetingSchema = {
  body: {
    type: 'object',
    required: ['at', 'mode'],
    additionalProperties: false,
    properties: {
      at: { type: 'string', maxLength: 64 },
      mode: { type: 'string', enum: ['in_person', 'virtual'] },
      where: { type: 'string', maxLength: MEETING_WHERE_MAX },
      note: { type: 'string', maxLength: MAX_TEAM_MESSAGE },
      whereSealed: { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: TEAM_SEALED_MAX },
      noteSealed: { type: 'string', pattern: TEAM_SEALED_TEXT, maxLength: TEAM_SEALED_MAX },
    },
  },
} as const;
const rsvpSchema = {
  body: { type: 'object', required: ['answer'], additionalProperties: false, properties: { answer: { type: 'string', enum: ['yes', 'no'] } } },
} as const;
const heldSchema = {
  body: { type: 'object', required: ['held'], additionalProperties: false, properties: { held: { type: 'boolean' } } },
} as const;

interface TeamMessageRow {
  id: string;
  member_id: string | null;
  member_link: string | null;
  author_id: string | null;
  created_at: Date;
  edited_at: Date | null;
  body_enc: Buffer;
  body_sealed: boolean;
  franking_tag_enc: Buffer | null;
  meeting_enc: Buffer | null;
  trust_share_enc: Buffer | null;
  author_handle: string;
  author_username_enc: Buffer | null;
  author_username_sealed: Buffer | null;
  author_username_hash_enc: Buffer | null;
  author_avatar_enc: Buffer | null;
  author_emblem_enc: Buffer | null;
  author_is_organizer: boolean;
  author_is_co_organizer: boolean;
}

const threadQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 200 },
      beforeCreatedAt: { type: 'string', format: 'date-time' },
      beforeId: { type: 'string', maxLength: 64 },
      afterCreatedAt: { type: 'string', format: 'date-time' },
      afterId: { type: 'string', maxLength: 64 },
    },
  },
} as const;

export async function registerNoShortcutsRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km: NoShortcutsKeyManager = app.keyManager;
  const windowMs = config.rosterVisibilityWindowMs;
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'no-shortcuts-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // A write that starts one of these features is refused unless the policy version in force describes
  // them. A write that only stops something is not refused here.
  function refuseBeforeV38(reply: FastifyReply): boolean {
    if (policyDescribesNoShortcuts(config.policyVersion)) return false;
    reply.code(403);
    void reply.send({ error: 'feature_unavailable' });
    return true;
  }

  async function memberOr403(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<string | null> {
    const me = await memberParticipantId(app.db, request.auth, request.params.id);
    if (!me) {
      reply.code(403);
      void reply.send({ error: 'members_only' });
      return null;
    }
    return me;
  }

  async function dekOr404(initiativeId: string, reply: FastifyReply): Promise<string | null> {
    const ref = await contentDekRef(app.db, initiativeId);
    if (!ref) {
      reply.code(404);
      void reply.send({ error: 'initiative_not_found' });
      return null;
    }
    return ref;
  }

  // Everyone sees how many members chose each level, as of the last boundary. Levels 2 and 3 name their
  // members to the whole group, level 1 only to the organizing team. The organizer is left out.
  app.get<{ Params: { id: string } }>('/initiatives/:id/ladder', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberOr403(request, reply);
    if (!me) return reply;
    const initiativeId = request.params.id;
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const asOf = totalsAsOf(windowMs);
    const lead = await isLead(app.db, request.auth, initiativeId);
    const members = (await membersWithMeta(app.db, km, initiativeId, dekRef, asOf)).filter((m) => !m.isOrganizer);
    const totals: [number, number, number, number] = [0, 0, 0, 0];
    const names: Record<1 | 2 | 3, { handle: string; name: string; sealedName: SealedName | null; teamThread?: boolean }[]> = { 1: [], 2: [], 3: [] };
    for (const m of members) {
      const level = shownLevel(m.meta, asOf);
      totals[level]++;
      if (level > 0 && (level >= 2 || lead)) {
        names[level as 1 | 2 | 3].push({
          handle: m.handle,
          name: await displayName(km, dekRef, m.usernameEnc, m.handle),
          sealedName: await m.sealedName(),
          ...(lead ? { teamThread: !m.isCoOrganizer } : {}),
        });
      }
    }
    const sorted = <T extends { name: string }>(list: T[]) => list.sort((a, b) => byName(a.name, b.name));
    const mine = (await readOwnMeta(app.db, km, me, dekRef).catch(() => ({}))) as { level?: unknown };
    return {
      totals,
      nextMarkInMs: msUntilNextTotals(windowMs),
      mine: isLadderLevel(mine.level) ? mine.level : 0,
      ...(lead ? { open: sorted(names[1]) } : {}),
      group: sorted(names[2]),
      public: sorted(names[3]),
    };
  });

  // A member sets their own level. Levels 2 and 3 need the ticked confirmation in the request, which is
  // not stored. The organizer is refused, being known already.
  app.put<{ Params: { id: string }; Body: { level: LadderLevel; confirmed?: boolean } }>(
    '/initiatives/:id/ladder',
    { schema: ladderSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      const { level, confirmed } = request.body;
      if (level !== 0 && refuseBeforeV38(reply)) return reply;
      if (!LADDER_LEVELS.includes(level)) {
        reply.code(400);
        return { error: 'invalid_level' };
      }
      if (level >= 2 && confirmed !== true) {
        reply.code(400);
        return { error: 'ladder_confirmation_required' };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const { rows } = await client.query<{ is_organizer: boolean }>('select is_organizer from participants where id = $1', [me]);
        if (rows[0]?.is_organizer) return 'organizer' as const;
        const meta = await readOwnMeta(client, km, me, dekRef);
        await writeOwnMeta(client, km, me, dekRef, withLevel(meta, level, windowMs));
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'organizer') {
        reply.code(403);
        return { error: 'organizer_already_known' };
      }
      return { level };
    },
  );

  // Each area's total, as of the last boundary, is withheld below five. The count of members with no area
  // is withheld below five and whenever any area is withheld. The organizing team also sees which areas
  // none of them chose.
  app.get<{ Params: { id: string } }>('/initiatives/:id/areas', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberOr403(request, reply);
    if (!me) return reply;
    const initiativeId = request.params.id;
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const settings = await readInitiativeAreaSettings(app.db, initiativeId, km);
    const areas = settings?.areas ?? [];
    const building: CoverageBuilding = settings?.building ?? 'factory';
    const asOf = totalsAsOf(windowMs);
    const members = await membersWithMeta(app.db, km, initiativeId, dekRef, asOf);
    const counts = new Map<string, number>(areas.map((a) => [a.id, 0]));
    let unchosen = 0;
    for (const m of members) {
      const area = shownArea(m.meta, asOf);
      if (area !== null && counts.has(area)) counts.set(area, counts.get(area)! + 1);
      else unchosen++;
    }
    const coverage = areas.map((a) => {
      const n = counts.get(a.id) ?? 0;
      return { areaId: a.id, count: n < COVERAGE_FLOOR ? null : n };
    });
    const anyWithheld = coverage.some((c) => c.count === null);
    const own = await readOwnMeta(app.db, km, me, dekRef).catch(() => ({}) as { area?: string | null });
    const mine = own.area && counts.has(own.area) ? own.area : null;
    let teamless: string[] | undefined;
    if (await isLead(app.db, request.auth, initiativeId)) {
      const teamAreas = new Set(members.filter((m) => m.isOrganizer || m.isCoOrganizer).map((m) => shownArea(m.meta, asOf)));
      teamless = areas.filter((a) => !teamAreas.has(a.id)).map((a) => a.id);
    }
    return {
      areas,
      coverage,
      nextMarkInMs: msUntilNextTotals(windowMs),
      unchosen: anyWithheld || unchosen < COVERAGE_FLOOR ? null : unchosen,
      mine,
      building,
      ...(teamless === undefined ? {} : { teamless }),
    };
  });

  // The organizing team replaces the list of areas. A sealed name must be under the newest group key, a
  // name stored sealed takes only a sealed one, and once the history is sealed a plain name is refused.
  app.put<{
    Params: { id: string };
    Body: { areas: Array<{ id?: string; name?: string; nameSealed?: string; estimate?: number | null }>; building?: CoverageBuilding };
  }>(
    '/initiatives/:id/areas',
    { schema: areasSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (refuseBeforeV38(reply)) return reply;
      const cleaned: Array<{ id?: string; name: string; estimate?: number | null; sealed: boolean }> = [];
      for (const a of request.body.areas) {
        if (a.name !== undefined && a.nameSealed !== undefined) {
          reply.code(400);
          return { error: 'sealed_text_not_allowed' };
        }
        if (a.nameSealed !== undefined) {
          if (await sealedUnderOldKey(app.db, request.params.id, 'all', [a.nameSealed])) {
            reply.code(409);
            return { error: KEY_NOT_NEWEST };
          }
          cleaned.push({ id: a.id, name: a.nameSealed, estimate: a.estimate, sealed: true });
          continue;
        }
        const name = (a.name ?? '').trim();
        if (name === '') {
          reply.code(400);
          return { error: 'area_name_required' };
        }
        cleaned.push({ id: a.id, name, estimate: a.estimate, sealed: false });
      }
      if (cleaned.some((a) => !a.sealed) && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return 'refused' as const;
        const stored = (await readInitiativeAreas(client, initiativeId, km)) ?? [];
        const current = new Set(stored.map((a) => a.id));
        const storedSealed = new Set(stored.filter((a) => a.nameSealed).map((a) => a.id));
        const seen = new Set<string>();
        const next: InitiativeArea[] = [];
        for (const a of cleaned) {
          const kept = a.id !== undefined && current.has(a.id) && !seen.has(a.id);
          const id = kept ? a.id! : randomUUID();
          seen.add(id);
          const keepsSealed = kept && storedSealed.has(id);
          if (keepsSealed && !a.sealed) return { error: 'sealed_text_required' } as const;
          next.push({ id, name: a.name, estimate: a.estimate ?? null, ...(a.sealed ? { nameSealed: true as const } : {}) });
        }
        return updateInitiativeAreas(client, initiativeId, next, app.keyManager, request.body.building);
      }, { plain: cleaned.some((a) => !a.sealed) });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'refused') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if ('error' in outcome) {
        reply.code(400);
        return { error: outcome.error };
      }
      return { areas: outcome.areas, building: outcome.building ?? 'factory' };
    },
  );

  // A member chooses their own area from the group's list. The change counts from the next boundary.
  app.put<{ Params: { id: string }; Body: { areaId: string | null } }>(
    '/initiatives/:id/areas/mine',
    { schema: myAreaSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const { areaId } = request.body;
      if (areaId !== null && refuseBeforeV38(reply)) return reply;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (areaId !== null) {
          const areas = (await readInitiativeAreas(client, initiativeId, km)) ?? [];
          if (!areas.some((a) => a.id === areaId)) return 'unknown' as const;
        }
        const meta = await readOwnMeta(client, km, me, dekRef);
        await writeOwnMeta(client, km, me, dekRef, withArea(meta, areaId, windowMs));
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'unknown') {
        reply.code(400);
        return { error: 'unknown_area' };
      }
      return { mine: areaId };
    },
  );

  const NOW_MS = "date_trunc('milliseconds', now())";

  interface ThreadQuery {
    limit?: number;
    beforeCreatedAt?: string;
    beforeId?: string;
    afterCreatedAt?: string;
    afterId?: string;
  }
  interface ThreadPage {
    limit: number;
    before?: { createdAt: string; id: string };
    after?: { createdAt: string; id: string };
  }
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function threadPage(q: ThreadQuery): ThreadPage {
    const limit = q.limit ?? TEAM_THREAD_PAGE;
    if (q.afterCreatedAt && q.afterId && UUID_RE.test(q.afterId)) return { limit, after: { createdAt: q.afterCreatedAt, id: q.afterId } };
    if (q.beforeCreatedAt && q.beforeId && UUID_RE.test(q.beforeId)) return { limit, before: { createdAt: q.beforeCreatedAt, id: q.beforeId } };
    return { limit };
  }

  async function wireMessage(r: TeamMessageRow, viewerId: string, ownerId: string | null, dekRef: string) {
    const authorIsLead = r.author_is_organizer || r.author_is_co_organizer;
    const author = r.author_id ?? ownerId;
    const authorRole = r.author_is_organizer ? 'organizer' : r.author_is_co_organizer ? 'coOrganizer' : 'member';
    return {
      id: r.id,
      fromMember: r.author_id === null || r.author_id === r.member_id,
      authorName: await displayName(km, dekRef, r.author_username_enc, r.author_handle),
      authorSealedName: await sealedNameOf(km, dekRef, r.author_handle, r.author_username_sealed, r.author_username_hash_enc),
      authorHandle: r.author_handle,
      authorAvatar: r.author_avatar_enc ? await km.unwrapDek(dekRef, r.author_avatar_enc).catch(() => DEFAULT_AVATAR) : DEFAULT_AVATAR,
      authorEmblem: authorIsLead && r.author_emblem_enc ? await km.unwrapDek(dekRef, r.author_emblem_enc).catch(() => null) : null,
      authorRole,
      mine: author === viewerId,
      body: await km.unwrapDek(dekRef, r.body_enc),
      ...(r.body_sealed ? { bodySealed: true as const } : {}),
      ...(r.body_sealed && r.franking_tag_enc ? { frankingTag: await km.unwrapDek(dekRef, r.franking_tag_enc).catch(() => '') } : {}),
      createdAt: r.created_at.toISOString(),
      editedAt: r.edited_at ? r.edited_at.toISOString() : null,
      meeting: r.meeting_enc ? (JSON.parse(await km.unwrapDek(dekRef, r.meeting_enc)) as StoredMeeting) : null,
      trustShare: r.trust_share_enc ? (JSON.parse(await km.unwrapDek(dekRef, r.trust_share_enc)) as { count: number }) : null,
    };
  }

  const MESSAGE_COLUMNS = `m.id, m.member_id, m.member_link, m.author_id, m.created_at, m.edited_at, m.body_enc, m.body_sealed, m.franking_tag_enc, m.meeting_enc, m.trust_share_enc,
    a.handle as author_handle, a.username_enc as author_username_enc, a.username_sealed as author_username_sealed,
    a.username_hash_enc as author_username_hash_enc, a.avatar_enc as author_avatar_enc,
    a.emblem_enc as author_emblem_enc, a.is_organizer as author_is_organizer,
    (a.co_organizer_state = 'accepted') as author_is_co_organizer`;

  async function threadMessages(initiativeId: string, memberId: string, viewerId: string, dekRef: string, page: ThreadPage) {
    const params: unknown[] = [initiativeId, memberId, page.limit, await teamThreadLink(app.db, km, memberId)];
    let keyset = '';
    if (page.after) {
      keyset = 'and (m.created_at > $5 or (m.created_at = $5 and m.id > $6))';
      params.push(page.after.createdAt, page.after.id);
    } else if (page.before) {
      keyset = 'and (m.created_at < $5 or (m.created_at = $5 and m.id < $6))';
      params.push(page.before.createdAt, page.before.id);
    }
    const order = page.after ? 'asc' : 'desc';
    const { rows } = await app.db.query<TeamMessageRow>(
      `select ${MESSAGE_COLUMNS}
         from team_messages m join participants a on a.id = coalesce(m.author_id, $2::uuid)
        where m.initiative_id = $1 and (m.member_id = $2 or m.member_link = $4) ${keyset}
        order by m.created_at ${order}, m.id ${order}
        limit $3`,
      params,
    );
    const ordered = page.after ? rows : rows.reverse();
    return Promise.all(ordered.map((r) => wireMessage(r, viewerId, memberId, dekRef)));
  }

  async function messageById(id: string, viewerId: string, dekRef: string, ownerId: string | null) {
    const { rows } = await app.db.query<TeamMessageRow>(
      `select ${MESSAGE_COLUMNS} from team_messages m join participants a on a.id = coalesce(m.author_id, $2::uuid) where m.id = $1`,
      [id, ownerId],
    );
    return rows[0] ? wireMessage(rows[0], viewerId, ownerId, dekRef) : null;
  }

  // When the organizing team writes to a member or invites them, the member is notified only if nothing
  // the team wrote before is still unread. A failed notice never fails the message.
  async function noticeTeamMessage(initiativeId: string, memberId: string, messageId: string): Promise<void> {
    try {
      const readTeam = (await readMarkerState(app.db, km, memberId))?.markers.team ?? null;
      const { rows } = await app.db.query<{ unread_before: boolean }>(
        `select exists (
           select 1 from team_messages m
            where m.initiative_id = $1 and (m.member_id = $2 or m.member_link = $4) and m.id <> $3
              and m.author_id is not null and m.author_id is distinct from $2
              and ($5::timestamptz is null or m.created_at > $5::timestamptz)
         ) as unread_before`,
        [initiativeId, memberId, messageId, await teamThreadLink(app.db, km, memberId), readTeam],
      );
      if (rows[0]?.unread_before) return;
      await app.db.query("delete from member_notice_routes where created_at < now() - interval '1 day'");
      await app.db.query(
        `insert into member_notice_routes (ref, notice, participant_id, initiative_id) values ($1, 'team_message', $2, $3)
         on conflict do nothing`,
        [messageId, memberId, initiativeId],
      );
      await enqueueMemberNotice(app.notificationQueue, { initiativeId, notice: 'team_message', ref: messageId });
    } catch (err) {
      app.log.warn({ err }, 'team message notice not queued');
    }
  }

  // Writes a message under the group's row lock, checking again there that the writer is not muted and,
  // writing for the team, is still on it.
  async function insertTeamMessage(
    request: FastifyRequest,
    initiativeId: string,
    memberId: string,
    authorId: string,
    body: string,
    dekRef: string,
    asLead: boolean,
    sealed = false,
  ) {
    return mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      const refusal = asLead ? await leadWriteRefusal(client, request.auth, initiativeId) : await memberWriteRefusal(client, request.auth, initiativeId);
      if (refusal) return { refused: refusal } as const;
      const enc = await km.wrapDek(dekRef, body);
      const link = await teamThreadLink(client, km, memberId);
      if (!link) throw new Error('team message for a member with no seat');
      await adoptLegacyTeamThread(client, initiativeId, memberId, link);
      const { rows } = await client.query<{ id: string }>(
        `insert into team_messages (initiative_id, member_link, author_id, body_enc, body_sealed, created_at)
         values ($1, $2, $3, $4, $5, ${NOW_MS}) returning id`,
        [initiativeId, link, asLead ? authorId : null, enc, sealed],
      );
      return rows[0]!.id;
    });
  }

  // A message's text comes plain or sealed, never both. Sealed text must be under the newest team key, and
  // once the group's history is sealed only sealed text is taken.
  async function messageText(initiativeId: string, body: MessageBody): Promise<{ text: string; sealed: boolean } | { status: number; error: string }> {
    if (body.bodySealed !== undefined) {
      if (body.body !== undefined) return { status: 400, error: 'sealed_text_not_allowed' };
      if (teamSealedEpoch(body.bodySealed) !== (await newestTeamEpoch(app.db, initiativeId))) return { status: 409, error: 'team_key_not_newest' };
      return { text: body.bodySealed, sealed: true };
    }
    if (await plainFormRefused(app.db, initiativeId)) return { status: 409, error: PLAIN_FORM_REFUSED };
    const text = (body.body ?? '').trim();
    return text ? { text, sealed: false } : { status: 400, error: 'body_required' };
  }

  // A member reads their own conversation with the organizing team. Organizers and co-organizers have
  // none.
  app.get<{ Params: { id: string }; Querystring: ThreadQuery }>(
    '/initiatives/:id/team-thread',
    { schema: threadQuerySchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      if (await isLead(app.db, request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'team_thread_is_for_members' };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      return { messages: await threadMessages(initiativeId, me, me, dekRef, threadPage(request.query)) };
    },
  );

  // A member writes to the organizing team, unless they are muted.
  app.post<{ Params: { id: string }; Body: MessageBody }>(
    '/initiatives/:id/team-thread',
    { schema: bodySchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      if (await isLead(app.db, request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'team_thread_is_for_members' };
      }
      const muted = await memberWriteRefusal(app.db, request.auth, initiativeId);
      if (refuseBeforeV38(reply)) return reply;
      if (muted) {
        reply.code(403);
        return { error: muted };
      }
      const text = await messageText(initiativeId, request.body);
      if ('error' in text) {
        reply.code(text.status);
        return { error: text.error };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const outcome = await insertTeamMessage(request, initiativeId, me, me, text.text, dekRef, false, text.sealed);
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (typeof outcome !== 'string') {
        reply.code(403);
        return { error: outcome.refused };
      }
      return messageById(outcome, me, dekRef, me);
    },
  );

  // For the organizing team only: the conversations, most recent first, with each member's name and
  // avatar.
  app.get<{ Params: { id: string }; Querystring: { beforeAt?: string; beforeId?: string; limit?: number } }>('/initiatives/:id/team-threads', {
    preHandler: requireAuth(config),
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          beforeAt: { type: 'string', format: 'date-time', maxLength: 40 },
          beforeId: { type: 'string', format: 'uuid' },
          limit: { type: 'integer', minimum: 1, maximum: TEAM_THREADS_LISTED },
        },
      },
    },
  }, async (request, reply) => {
    const initiativeId = request.params.id;
    if (!(await isLead(app.db, request.auth, initiativeId))) {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const viewer = await memberParticipantId(app.db, request.auth, initiativeId);
    const before = request.query.beforeAt && request.query.beforeId ? { at: request.query.beforeAt, id: request.query.beforeId } : null;
    const pageSize = request.query.limit ?? TEAM_THREADS_LISTED;
    const { rows } = await app.db.query<{ id: string; at_us: string; member_id: string | null; member_link: string | null; created_at: Date; from_member: boolean; unread: boolean }>(
      `select t.id, to_char(t.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at_us,
              t.member_id, t.member_link, t.at as created_at, t.from_member,
              (t.from_member and (r.read_at is null or t.at > r.read_at)) as unread from (
         select distinct on (thread) thread, member_id, member_link, at, from_member, id from (
              select coalesce(m.member_id::text, m.member_link) as thread, m.member_id, m.member_link, m.created_at as at,
                     (m.author_id is null or m.author_id is not distinct from m.member_id) as from_member, m.id
                from team_messages m where m.initiative_id = $1
              union all
              select coalesce(m.member_id::text, m.member_link), m.member_id, m.member_link, m.answered_at as at, true as from_member, m.id
                from team_messages m where m.initiative_id = $1 and m.answered_at is not null
         ) activity
          order by thread, at desc, from_member desc, id desc
       ) t
       left join team_thread_reads r on r.lead_id = $3 and (r.member_id = t.member_id or r.member_link = t.member_link)
       where $4::timestamptz is null or (t.at, t.id) < ($4::timestamptz, $5::uuid)
       order by t.at desc, t.id desc
       limit $2`,
      [initiativeId, pageSize, viewer, before?.at ?? null, before?.id ?? null],
    );
    const last = rows.at(-1);
    const next = last && rows.length === pageSize ? { at: last.at_us, id: last.id } : null;
    const owners = await teamThreadOwners(app.db, km, initiativeId, dekRef, rows);
    const ownerOf = (r: { member_id: string | null; member_link: string | null }) => r.member_id ?? (r.member_link ? owners.get(r.member_link) ?? null : null);
    const ids = [...new Set(rows.flatMap((r) => { const id = ownerOf(r); return id ? [id] : []; }))];
    const { rows: people } = await app.db.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; avatar_enc: Buffer | null }>(
      'select id, handle, username_enc, username_sealed, username_hash_enc, avatar_enc from participants where id = any($1::uuid[])',
      [ids],
    );
    const byId = new Map(people.map((p) => [p.id, p]));
    const listed = rows.flatMap((r) => {
      const p = byId.get(ownerOf(r) ?? '');
      return p ? [{ r, p }] : [];
    });
    return {
      threads: await Promise.all(
        listed.map(async ({ r, p }) => ({
          memberHandle: p.handle,
          memberName: await displayName(km, dekRef, p.username_enc, p.handle),
          memberSealedName: await sealedNameOf(km, dekRef, p.handle, p.username_sealed, p.username_hash_enc),
          memberAvatar: p.avatar_enc ? await km.unwrapDek(dekRef, p.avatar_enc).catch(() => DEFAULT_AVATAR) : DEFAULT_AVATAR,
          lastAt: r.created_at.toISOString(),
          lastFromMember: r.from_member,
          unread: r.unread,
        })),
      ),
      next,
    };
  });

  async function memberByHandle(initiativeId: string, handle: string) {
    const { rows } = await app.db.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; is_organizer: boolean; co_organizer_state: string; team_can_write_enc: Buffer | null }>(
      'select id, handle, username_enc, username_sealed, username_hash_enc, is_organizer, co_organizer_state, team_can_write_enc from participants where initiative_id = $1 and handle = $2',
      [initiativeId, handle],
    );
    return rows[0] ?? null;
  }

  // For the organizing team only: one member's conversation, which exists for every member, with whether
  // that member's app can write to the team yet.
  app.get<{ Params: { id: string; handle: string }; Querystring: ThreadQuery }>(
    '/initiatives/:id/team-threads/:handle',
    { schema: threadQuerySchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const initiativeId = request.params.id;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const member = await memberByHandle(initiativeId, request.params.handle);
      const viewer = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!member || !viewer || member.is_organizer || member.co_organizer_state === 'accepted') {
        reply.code(404);
        return { error: 'member_not_found' };
      }
      const page = threadPage(request.query);
      if (!page.before) await markTeamThreadRead(app.db, initiativeId, viewer, member.id, km);
      return {
        member: {
          handle: member.handle,
          name: await displayName(km, dekRef, member.username_enc, member.handle),
          sealedName: await sealedNameOf(km, dekRef, member.handle, member.username_sealed, member.username_hash_enc),
          canWrite: await teamCanWriteOf(km, dekRef, member.team_can_write_enc),
        },
        messages: await threadMessages(initiativeId, member.id, viewer, dekRef, page),
      };
    },
  );

  // The organizing team writes to a member. Refused to a muted organizer or co-organizer, or one who lost
  // that standing.
  app.post<{ Params: { id: string; handle: string }; Body: MessageBody }>(
    '/initiatives/:id/team-threads/:handle',
    { schema: bodySchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const text = await messageText(initiativeId, request.body);
      if ('error' in text) {
        reply.code(text.status);
        return { error: text.error };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const member = await memberByHandle(initiativeId, request.params.handle);
      const author = await memberParticipantId(app.db, request.auth, initiativeId);
      if (refuseBeforeV38(reply)) return reply;
      if (!member || !author || member.id === author || member.is_organizer || member.co_organizer_state === 'accepted') {
        reply.code(404);
        return { error: 'member_not_found' };
      }
      const outcome = await insertTeamMessage(request, initiativeId, member.id, author, text.text, dekRef, true, text.sealed);
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (typeof outcome !== 'string') {
        reply.code(403);
        return { error: outcome.refused };
      }
      await noticeTeamMessage(initiativeId, member.id, outcome);
      return messageById(outcome, author, dekRef, member.id);
    },
  );

  // A message is found only for its author, and no such message and not yours get the same answer.
  async function ownMessage(request: FastifyRequest, messageId: string) {
    if (!UUID_RE.test(messageId)) return null;
    const { rows } = await app.db.query<{ initiative_id: string; member_id: string | null; member_link: string | null; author_id: string | null; is_meeting: boolean; body_sealed: boolean }>(
      'select initiative_id, member_id, member_link, author_id, (meeting_enc is not null or trust_share_enc is not null) as is_meeting, body_sealed from team_messages where id = $1',
      [messageId],
    );
    const row = rows[0];
    const me = row ? await memberParticipantId(app.db, request.auth, row.initiative_id) : null;
    if (!row || !me) return null;
    const myLink = row.member_link ? await teamThreadLink(app.db, km, me) : null;
    const inOwnThread = row.member_id === me || (row.member_link !== null && row.member_link === myLink);
    const mine = row.author_id === me || (row.author_id === null && inOwnThread);
    return mine
      ? { initiativeId: row.initiative_id, me, isMeeting: row.is_meeting, inOwnThread, sealed: row.body_sealed, link: myLink }
      : null;
  }

  // Only the author edits a message, while they may still write in that conversation. Meetings and shared
  // counts are not edited. A sealed message takes only sealed words, and an edit drops any franking tag.
  app.post<{ Params: { messageId: string }; Body: MessageBody }>(
    '/team-messages/:messageId/edit',
    { schema: bodySchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const own = await ownMessage(request, request.params.messageId);
      if (!own) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      if (refuseBeforeV38(reply)) return reply;
      if (own.isMeeting) {
        reply.code(409);
        return { error: 'meeting_not_editable' };
      }
      const gate = (db: Parameters<typeof memberWriteRefusal>[0]) =>
        own.inOwnThread ? memberWriteRefusal(db, request.auth, own.initiativeId) : leadWriteRefusal(db, request.auth, own.initiativeId);
      const refusal = await gate(app.db);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const text = await messageText(own.initiativeId, request.body);
      if ('error' in text) {
        reply.code(text.status);
        return { error: text.error };
      }
      if (own.sealed && !text.sealed) {
        reply.code(409);
        return { error: 'update_required' };
      }
      const dekRef = await dekOr404(own.initiativeId, reply);
      if (!dekRef) return reply;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, own.initiativeId, async (client) => {
        const stillAllowed = await gate(client);
        if (stillAllowed) return { refused: stillAllowed } as const;
        const { rows: kind } = await client.query<{ body_sealed: boolean }>('select body_sealed from team_messages where id = $1', [request.params.messageId]);
        if (kind[0]?.body_sealed === true && !text.sealed) return { stale: true } as const;
        await client.query(
          `update team_messages set body_enc = $3, body_sealed = $4, edited_at = now(), franking_tag_enc = null
            where id = $1 and (author_id = $2 or (author_id is null and member_link = $5))`,
          [request.params.messageId, own.me, await km.wrapDek(dekRef, text.text), text.sealed, own.link],
        );
        return { edited: true } as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      if ('stale' in outcome) {
        reply.code(409);
        return { error: 'update_required' };
      }
      return messageById(request.params.messageId, own.me, dekRef, own.inOwnThread ? own.me : null);
    },
  );

  // Only the author deletes a message, muted or not.
  app.delete<{ Params: { messageId: string } }>('/team-messages/:messageId', { preHandler: [requireAuth(config), writeRateLimit] }, async (request, reply) => {
    const own = await ownMessage(request, request.params.messageId);
    if (!own) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    const outcome = await mutateUnlessInitiativeFrozen(app.db, own.initiativeId, (client) =>
      client.query('delete from team_messages where id = $1 and (author_id = $2 or (author_id is null and member_link = $3))', [
        request.params.messageId,
        own.me,
        own.link,
      ]),
    );
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    return { deleted: true };
  });

  async function readMeeting(client: PoolClient, messageId: string, dekRef: string): Promise<StoredMeeting | null> {
    const { rows } = await client.query<{ meeting_enc: Buffer | null }>('select meeting_enc from team_messages where id = $1 for update', [messageId]);
    return rows[0]?.meeting_enc ? (JSON.parse(await km.unwrapDek(dekRef, rows[0].meeting_enc)) as StoredMeeting) : null;
  }
  async function writeMeeting(client: PoolClient, messageId: string, dekRef: string, meeting: StoredMeeting) {
    await client.query('update team_messages set meeting_enc = $2 where id = $1', [messageId, await km.wrapDek(dekRef, JSON.stringify(meeting))]);
  }
  async function meetingMessage(messageId: string) {
    if (!UUID_RE.test(messageId)) return null;
    const { rows } = await app.db.query<{ initiative_id: string; member_id: string | null; member_link: string | null }>(
      'select initiative_id, member_id, member_link from team_messages where id = $1 and meeting_enc is not null',
      [messageId],
    );
    return rows[0] ?? null;
  }

  // The organizing team invites one member to a private meeting in that member's conversation, at most 90
  // days ahead. The place and note come plain or sealed to the newest team key.
  app.post<{ Params: { id: string; handle: string }; Body: { at: string; mode: MeetingMode; where?: string; note?: string; whereSealed?: string; noteSealed?: string } }>(
    '/initiatives/:id/team-threads/:handle/meetings',
    { schema: meetingSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (refuseBeforeV38(reply)) return reply;
      const { whereSealed, noteSealed } = request.body;
      if ((whereSealed !== undefined && request.body.where !== undefined) || (noteSealed !== undefined && request.body.note !== undefined)) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (whereSealed !== undefined || noteSealed !== undefined) {
        const newest = await newestTeamEpoch(app.db, initiativeId);
        if ([whereSealed, noteSealed].some((t) => t !== undefined && teamSealedEpoch(t) !== newest)) {
          reply.code(409);
          return { error: 'team_key_not_newest' };
        }
      }
      if (whereSealed === undefined && noteSealed !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      if (whereSealed === undefined && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const where = whereSealed ?? (request.body.where ?? '').trim();
      if (!where) {
        reply.code(400);
        return { error: 'meeting_where_required' };
      }
      if (whereSealed !== undefined && request.body.note !== undefined && request.body.note.trim() !== '') {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      const at = Date.parse(request.body.at);
      const now = Date.now();
      if (!Number.isFinite(at) || at <= now || at > now + MEETING_DAYS_AHEAD * DAY_MS) {
        reply.code(400);
        return { error: 'meeting_date_invalid' };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const member = await memberByHandle(initiativeId, request.params.handle);
      const author = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!member || !author || member.id === author || member.is_organizer || member.co_organizer_state === 'accepted') {
        reply.code(404);
        return { error: 'member_not_found' };
      }
      const meeting: StoredMeeting = {
        at: new Date(at).toISOString(),
        mode: request.body.mode,
        where,
        ...(whereSealed !== undefined ? { whereSealed: true as const } : {}),
        rsvp: null,
        heldAt: null,
      };
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return 'refused' as const;
        const link = await teamThreadLink(client, km, member.id);
        if (!link) return 'refused' as const;
        await adoptLegacyTeamThread(client, initiativeId, member.id, link);
        const { rows } = await client.query<{ id: string }>(
          `insert into team_messages (initiative_id, member_link, author_id, body_enc, body_sealed, meeting_enc, created_at)
           values ($1, $2, $3, $4, $5, $6, ${NOW_MS}) returning id`,
          [
            initiativeId,
            link,
            author,
            await km.wrapDek(dekRef, noteSealed ?? (request.body.note ?? '').trim()),
            noteSealed !== undefined,
            await km.wrapDek(dekRef, JSON.stringify(meeting)),
          ],
        );
        return rows[0]!.id;
      }, { plain: whereSealed === undefined });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'refused') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      await noticeTeamMessage(initiativeId, member.id, outcome);
      return messageById(outcome, author, dekRef, member.id);
    },
  );

  // Only the invited member answers, until the meeting starts or is marked held.
  app.post<{ Params: { messageId: string }; Body: { answer: 'yes' | 'no' } }>(
    '/team-messages/:messageId/rsvp',
    { schema: rsvpSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const row = await meetingMessage(request.params.messageId);
      const me = row ? await memberParticipantId(app.db, request.auth, row.initiative_id) : null;
      const isTheirs = !!row && !!me && (row.member_id === me || (row.member_link !== null && row.member_link === (await teamThreadLink(app.db, km, me))));
      if (!row || !me || !isTheirs) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      const answer = request.body.answer;
      if (answer === 'yes' && refuseBeforeV38(reply)) return reply;
      const dekRef = await dekOr404(row.initiative_id, reply);
      if (!dekRef) return reply;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, row.initiative_id, async (client) => {
        const meeting = await readMeeting(client, request.params.messageId, dekRef);
        if (!meeting) return 'gone' as const;
        if (meeting.heldAt) return 'held' as const;
        if (Date.parse(meeting.at) <= Date.now()) return 'started' as const;
        await writeMeeting(client, request.params.messageId, dekRef, { ...meeting, rsvp: answer });
        await client.query('update team_messages set answered_at = now() where id = $1', [request.params.messageId]);
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'gone') {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      if (outcome === 'held' || outcome === 'started') {
        reply.code(409);
        return { error: outcome === 'held' ? 'meeting_held' : 'meeting_started' };
      }
      return messageById(request.params.messageId, me, dekRef, me);
    },
  );

  // An organizer or co-organizer marks a meeting held once its time has passed and the member said yes.
  // That adds one to its week's count of organizing conversations, which records neither who nor with
  // whom.
  app.post<{ Params: { messageId: string }; Body: { held: boolean } }>(
    '/team-messages/:messageId/held',
    { schema: heldSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const row = await meetingMessage(request.params.messageId);
      if (!row || !(await isLead(app.db, request.auth, row.initiative_id))) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      const refusal = await leadWriteRefusal(app.db, request.auth, row.initiative_id);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const held = request.body.held;
      if (held && refuseBeforeV38(reply)) return reply;
      const viewer = await memberParticipantId(app.db, request.auth, row.initiative_id);
      const dekRef = await dekOr404(row.initiative_id, reply);
      if (!dekRef || !viewer) return reply;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, row.initiative_id, async (client) => {
        if (await leadWriteRefusal(client, request.auth, row.initiative_id)) return 'refused' as const;
        const meeting = await readMeeting(client, request.params.messageId, dekRef);
        if (!meeting) return 'gone' as const;
        if (Boolean(meeting.heldAt) === held) return 'ok' as const;
        if (held && Date.parse(meeting.at) > Date.now()) return 'not_yet' as const;
        if (held && meeting.rsvp !== 'yes') return 'not_accepted' as const;
        const week = epochAt(Date.parse(meeting.at));
        await writeMeeting(client, request.params.messageId, dekRef, { ...meeting, heldAt: held ? new Date().toISOString() : null });
        if (held) {
          await client.query(
            `insert into organizing_conversations_weekly (initiative_id, week, count) values ($1, $2, 1)
             on conflict (initiative_id, week) do update set count = organizing_conversations_weekly.count + 1`,
            [row.initiative_id, week],
          );
        } else {
          await client.query(
            'update organizing_conversations_weekly set count = greatest(count - 1, 0) where initiative_id = $1 and week = $2',
            [row.initiative_id, week],
          );
        }
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'refused') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (outcome === 'gone') {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      if (outcome === 'not_accepted' || outcome === 'not_yet') {
        reply.code(409);
        return { error: outcome === 'not_accepted' ? 'meeting_not_accepted' : 'meeting_not_yet' };
      }
      return messageById(request.params.messageId, viewer, dekRef, null);
    },
  );

  // Reminds the organizer or co-organizer who sent an invitation to mark it held, for seven days after its
  // time. Nothing is stored for this.
  app.get<{ Params: { id: string } }>('/initiatives/:id/meeting-reminders', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    if (!(await isLead(app.db, request.auth, initiativeId))) {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const viewer = await memberParticipantId(app.db, request.auth, initiativeId);
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef || !viewer) return reply;
    const { rows: invitations } = await app.db.query<{ id: string; meeting_enc: Buffer; member_id: string | null; member_link: string | null }>(
      `select m.id, m.meeting_enc, m.member_id, m.member_link
         from team_messages m
        where m.initiative_id = $1 and m.author_id = $2 and m.meeting_enc is not null
          and m.created_at > now() - make_interval(days => $3)
          and not exists (
            select 1 from team_messages n
             where n.initiative_id = m.initiative_id and n.meeting_enc is not null
               and coalesce(n.member_id::text, n.member_link) = coalesce(m.member_id::text, m.member_link)
               and (n.created_at, n.id) > (m.created_at, m.id))
        order by m.created_at`,
      [initiativeId, viewer, MEETING_DAYS_AHEAD + MEETING_REMINDER_DAYS + 1],
    );
    const owners = await teamThreadOwners(app.db, km, initiativeId, dekRef, invitations);
    const ownerIds = invitations.map((r) => r.member_id ?? (r.member_link ? owners.get(r.member_link) ?? null : null));
    const { rows: invited } = await app.db.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
      `select id, handle, username_enc, username_sealed, username_hash_enc from participants
        where id = any($1::uuid[]) and not is_organizer and co_organizer_state <> 'accepted'`,
      [[...new Set(ownerIds.filter((id): id is string => id !== null))]],
    );
    const invitedById = new Map(invited.map((p) => [p.id, p]));
    const rows = invitations.flatMap((r, i) => {
      const p = invitedById.get(ownerIds[i] ?? '');
      return p ? [{ handle: p.handle, username_enc: p.username_enc, username_sealed: p.username_sealed, username_hash_enc: p.username_hash_enc, id: r.id, meeting_enc: r.meeting_enc }] : [];
    });
    const now = Date.now();
    const reminders = [];
    for (const r of rows) {
      const m = JSON.parse(await km.unwrapDek(dekRef, r.meeting_enc)) as StoredMeeting;
      const at = Date.parse(m.at);
      if (m.heldAt || m.rsvp !== 'yes' || !(at <= now) || now - at > MEETING_REMINDER_DAYS * DAY_MS) continue;
      reminders.push({
        messageId: r.id,
        memberHandle: r.handle,
        memberName: await displayName(km, dekRef, r.username_enc, r.handle),
        memberSealedName: await sealedNameOf(km, dekRef, r.handle, r.username_sealed, r.username_hash_enc),
        at: m.at,
      });
    }
    return { reminders };
  });

  // The old button that counted a conversation is refused. The count comes only from meetings marked held.
  app.post<{ Params: { id: string } }>('/initiatives/:id/conversations', { preHandler: [requireAuth(config), writeRateLimit] }, async (_request, reply) => {
    reply.code(409);
    return { error: 'conversations_from_meetings' };
  });

  // A member can name only someone whose username they can already see: the organizing team, anyone with a
  // visible post in the general feed, and anyone at level 2 or 3.
  async function visibleToMembers(initiativeId: string, participantId: string, dekRef: string): Promise<boolean> {
    const { rows } = await app.db.query<{ shown: boolean; organizing_meta_enc: Buffer | null }>(
      `select (p.is_organizer or p.co_organizer_state = 'accepted' or ${hasVisiblePost('p', `'all'`)}) as shown, p.organizing_meta_enc
         from participants p where p.id = $1 and p.initiative_id = $2`,
      [participantId, initiativeId],
    );
    const row = rows[0];
    if (!row) return false;
    if (row.shown) return true;
    const meta = row.organizing_meta_enc ? await readOwnMeta(app.db, km, participantId, dekRef).catch(() => ({})) : {};
    return shownLevel(meta, totalsAsOf(windowMs)) >= 2;
  }

  async function resolveNamed(initiativeId: string, dekRef: string, naming: TrustNaming): Promise<{ id: string; handle: string; usernameEnc: Buffer | null } | null> {
    const digest = await computeUsernameHashDigest(km, dekRef, naming.nameHash);
    const handle = naming.handle ?? '';
    const { rows } = await app.db.query<{ id: string; handle: string; username_enc: Buffer | null }>(
      `select id, handle, username_enc from participants
        where initiative_id = $1 and (username_hash_digest = $2 or handle = $3)
        order by (username_hash_digest = $2) desc limit 1`,
      [initiativeId, digest, handle],
    );
    const row = rows[0];
    return row ? { id: row.id, handle: row.handle, usernameEnc: row.username_enc } : null;
  }

  // How many current members named this member in the last 30 days.
  async function namedCountFor(initiativeId: string, key: Buffer, digest: string): Promise<number> {
    const live = await app.db.query<{ id: string }>('select id from participants where initiative_id = $1', [initiativeId]);
    const liveDigests = new Set(live.rows.map((r) => memberDigest(key, r.id)));
    const received = await app.db.query<{ nominator_digest: string }>(
      'select nominator_digest from trust_nominations where initiative_id = $1 and nominee_digest = $2 and expires_at > now()',
      [initiativeId, digest],
    );
    return received.rows.filter((r) => liveDigests.has(r.nominator_digest)).length;
  }

  // The organizing team's count of members named by two or more, never who. The team's own nominations are
  // left out, and the count moves once a day.
  async function teamNamedCount(initiativeId: string, key: Buffer): Promise<number> {
    const { rows: people } = await app.db.query<{ id: string; lead: boolean }>(
      `select id, (is_organizer or co_organizer_state = 'accepted') as lead from participants where initiative_id = $1`,
      [initiativeId],
    );
    const lead = new Map(people.map((p) => [memberDigest(key, p.id), p.lead]));
    const { rows } = await app.db.query<{ nominator_digest: string; nominee_digest: string }>(
      `select nominator_digest, nominee_digest from trust_nominations
        where initiative_id = $1 and created_at <= date_trunc('day', now()) and expires_at > date_trunc('day', now())`,
      [initiativeId],
    );
    const byNominee = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!lead.has(r.nominee_digest)) continue;
      if (lead.get(r.nominator_digest) !== false) continue;
      const set = byNominee.get(r.nominee_digest) ?? new Set<string>();
      set.add(r.nominator_digest);
      byNominee.set(r.nominee_digest, set);
    }
    let count = 0;
    for (const set of byNominee.values()) if (set.size >= TRUST_FLOOR) count += 1;
    return count;
  }

  async function heldMeetingWith(initiativeId: string, memberId: string, dekRef: string): Promise<boolean> {
    const { rows } = await app.db.query<{ meeting_enc: Buffer }>(
      'select meeting_enc from team_messages where initiative_id = $1 and (member_id = $2 or member_link = $3) and meeting_enc is not null',
      [initiativeId, memberId, await teamThreadLink(app.db, km, memberId)],
    );
    for (const r of rows) {
      const m = JSON.parse(await km.unwrapDek(dekRef, r.meeting_enc)) as StoredMeeting;
      if (m.heldAt) return true;
    }
    return false;
  }

  // An organizer or co-organizer marks a member verified in person, only after a meeting with them was
  // marked held, and any of them may remove it. The mark keeps its time, never who made it. Removing it
  // drops the member's Verified chat key copies and makes a new key due.
  app.post<{ Params: { id: string; handle: string }; Body: { verified: boolean } }>(
    '/initiatives/:id/members/:handle/verified',
    { schema: { body: { type: 'object', required: ['verified'], additionalProperties: false, properties: { verified: { type: 'boolean' } } } }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const target = await memberByHandle(initiativeId, request.params.handle);
      if (!target) {
        reply.code(404);
        return { error: 'member_not_found' };
      }
      const { rows: standing } = await app.db.query<{ lead: boolean }>(
        `select (is_organizer or co_organizer_state = 'accepted') as lead from participants where id = $1`,
        [target.id],
      );
      if (standing[0]?.lead) {
        reply.code(400);
        return { error: 'leads_are_not_verified' };
      }
      const verified = request.body.verified;
      if (verified && !(await heldMeetingWith(initiativeId, target.id, dekRef))) {
        reply.code(409);
        return { error: 'verification_needs_held_meeting' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: true as const };
        const meta = await readOwnMeta(client, km, target.id, dekRef);
        const next = { ...meta };
        if (verified) next.verifiedAt = meta.verifiedAt ?? new Date().toISOString();
        else {
          delete next.verifiedAt;
          delete next.verifiedKey;
          if (isVerifiedMeta(meta)) await makeVerifiedRenewalDue(client, initiativeId);
        }
        await writeOwnMeta(client, km, target.id, dekRef, next);
        return { verifiedAt: next.verifiedAt ?? null };
      });
      if (outcome === 'frozen' || 'refused' in outcome) {
        reply.code(403);
        return { error: outcome === 'frozen' ? 'initiative_frozen' : 'organizer_only' };
      }
      await publishDisconnectSubject(app.redis, target.id).catch((err: unknown) => {
        request.log.warn({ err }, 'verification changed but its socket disconnect failed');
      });
      await publishCommitted(app.redis, request.log, initiativeId, { type: 'verified_changed' }, 'verified', 'a verification change');
      return { verified, verifiedAt: outcome.verifiedAt };
    },
  );

  // The list of verified members goes to the organizing team and to verified members only. Anyone else
  // gets an empty list.
  app.get<{ Params: { id: string } }>('/initiatives/:id/verified', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberOr403(request, reply);
    if (!me) return reply;
    const initiativeId = request.params.id;
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const lead = await isLead(app.db, request.auth, initiativeId);
    const mine = !lead && isVerifiedMeta(await readOwnMeta(app.db, km, me, dekRef).catch(() => ({})));
    if (!mine && !lead) return { members: [], mine: false };
    const everyone = await membersWithMeta(app.db, km, initiativeId, dekRef, null);
    const verified = everyone.filter((m) => !m.isOrganizer && !m.isCoOrganizer && isVerifiedMeta(m.meta));
    return { members: verified.map((m) => m.handle), mine };
  });

  // A member sees whom they named and how many named them, the number only from two up. The organizing
  // team also sees its own count, from five up.
  app.get<{ Params: { id: string } }>('/initiatives/:id/trust', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberOr403(request, reply);
    if (!me) return reply;
    const initiativeId = request.params.id;
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const key = await trustKey(km, dekRef);
    const mineDigest = memberDigest(key, me);
    const made = await app.db.query<{ pair_enc: Buffer; created_at: Date }>(
      `select pair_enc, created_at from trust_nominations
        where initiative_id = $1 and nominator_digest = $2 and expires_at > now() order by created_at desc`,
      [initiativeId, mineDigest],
    );
    const mine: Array<{ handle: string; name: string; sealedName: SealedName | null; createdAt: string }> = [];
    for (const r of made.rows) {
      const pair = JSON.parse(await km.unwrapDek(dekRef, r.pair_enc)) as { nominee: string };
      const { rows } = await app.db.query<{ handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
        'select handle, username_enc, username_sealed, username_hash_enc from participants where id = $1',
        [pair.nominee],
      );
      const n = rows[0];
      if (n) {
        mine.push({
          handle: n.handle,
          name: await displayName(km, dekRef, n.username_enc, n.handle),
          sealedName: await sealedNameOf(km, dekRef, n.handle, n.username_sealed, n.username_hash_enc),
          createdAt: r.created_at.toISOString(),
        });
      }
    }
    const count = await namedCountFor(initiativeId, key, mineDigest);
    const teamNamed = (await isLead(app.db, request.auth, initiativeId))
      ? { count: await teamNamedCount(initiativeId, key).then((n) => (n >= TEAM_NAMED_FLOOR ? n : null)) }
      : undefined;
    return { mine, namedCount: count >= TRUST_FLOOR ? count : null, ...(teamNamed ? { teamNamed } : {}) };
  });

  // A member may send the number who named them into their own conversation with the team, from two up.
  // The server writes the number, and the message cannot be edited.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/trust/share',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      if (await isLead(app.db, request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'team_thread_is_for_members' };
      }
      const muted = await memberWriteRefusal(app.db, request.auth, initiativeId);
      if (refuseBeforeV38(reply)) return reply;
      if (muted) {
        reply.code(403);
        return { error: muted };
      }
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const count = await namedCountFor(initiativeId, await trustKey(km, dekRef), memberDigest(await trustKey(km, dekRef), me));
      if (count < TRUST_FLOOR) {
        reply.code(409);
        return { error: 'trust_below_floor' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillMuted = await memberWriteRefusal(client, request.auth, initiativeId);
        if (stillMuted) return { refused: stillMuted } as const;
        const link = await teamThreadLink(client, km, me);
        if (!link) return { refused: 'not_a_member' } as const;
        await adoptLegacyTeamThread(client, initiativeId, me, link);
        const { rows } = await client.query<{ id: string }>(
          `insert into team_messages (initiative_id, member_link, author_id, body_enc, trust_share_enc, created_at)
           values ($1, $2, null, $3, $4, ${NOW_MS}) returning id`,
          [initiativeId, link, await km.wrapDek(dekRef, ''), await km.wrapDek(dekRef, JSON.stringify({ count }))],
        );
        return rows[0]!.id;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (typeof outcome !== 'string') {
        reply.code(403);
        return { error: outcome.refused };
      }
      reply.code(201);
      return { message: await messageById(outcome, me, dekRef, me) };
    },
  );

  // A member names someone by a hash of the typed name, or a handle, never the name itself. Nobody found
  // and nobody visible get the same answer. A nomination is stored under keyed digests and lasts 30 days,
  // with at most 50 live per member.
  app.post<{ Params: { id: string }; Body: { name?: string; nameHash?: string; handle?: string } }>(
    '/initiatives/:id/trust',
    { schema: trustSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberOr403(request, reply);
      if (!me) return reply;
      const initiativeId = request.params.id;
      const dekRef = await dekOr404(initiativeId, reply);
      if (!dekRef) return reply;
      const { name, nameHash, handle } = request.body;
      const naming: TrustNaming | null =
        nameHash !== undefined && name === undefined ? { nameHash, ...(handle !== undefined ? { handle } : {}) } : null;
      if (!naming) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const target = await resolveNamed(initiativeId, dekRef, naming);
      if (refuseBeforeV38(reply)) return reply;
      if (target && target.id === me) {
        reply.code(400);
        return { error: 'trust_self' };
      }
      if (!target || !(await visibleToMembers(initiativeId, target.id, dekRef))) {
        reply.code(404);
        return { error: 'trust_member_not_found' };
      }
      const key = await trustKey(km, dekRef);
      const pair = pairDigest(key, me, target.id);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const { rows: held } = await client.query<{ total: string; again: boolean }>(
          `select count(*) as total, bool_or(pair_digest = $3) as again from trust_nominations
            where initiative_id = $1 and nominator_digest = $2 and expires_at > now()`,
          [initiativeId, memberDigest(key, me), pair],
        );
        if (Number(held[0]?.total ?? 0) >= TRUST_MAX && !held[0]?.again) return 'limit' as const;
        await client.query('delete from trust_nominations where initiative_id = $1 and pair_digest = $2', [initiativeId, pair]);
        await client.query(
          `insert into trust_nominations (initiative_id, pair_digest, nominator_digest, nominee_digest, pair_enc, expires_at)
           values ($1, $2, $3, $4, $5, now() + make_interval(days => $6))`,
          [initiativeId, pair, memberDigest(key, me), memberDigest(key, target.id), await km.wrapDek(dekRef, JSON.stringify({ nominator: me, nominee: target.id })), TRUST_DAYS],
        );
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'limit') {
        reply.code(400);
        return { error: 'trust_limit', limit: TRUST_MAX };
      }
      return { named: true };
    },
  );

  // A member withdraws a nomination they made.
  app.delete<{ Params: { id: string; handle: string } }>('/initiatives/:id/trust/:handle', { preHandler: [requireAuth(config), writeRateLimit] }, async (request, reply) => {
    const me = await memberOr403(request, reply);
    if (!me) return reply;
    const initiativeId = request.params.id;
    const dekRef = await dekOr404(initiativeId, reply);
    if (!dekRef) return reply;
    const nominee = await memberByHandle(initiativeId, request.params.handle);
    if (nominee) {
      const pair = pairDigest(await trustKey(km, dekRef), me, nominee.id);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        client.query('delete from trust_nominations where initiative_id = $1 and pair_digest = $2', [initiativeId, pair]),
      );
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
    }
    return { withdrawn: true };
  });
}
