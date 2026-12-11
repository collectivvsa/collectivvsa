// Reporting a post, and the operators' review of reports. Members report through their session.
// Operators act on a case by its opaque reference, and the web server finds the post, author and group
// behind it without returning them.
import type { PostAudience } from '../posts/repository.js';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { FRANKING_VALUE, frankingMatches, recordWords, sealedAuthor } from '../posts/sealedText.js';
import { requireAdmin } from '../admin/authenticate.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { REPORT_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { enqueueOperatorAlert } from '../notifications/queue.js';
import { getAdminProfile, logAdminAccess } from '../admin/repository.js';
import {
  deletePost,
  findPostById,
  getPostAttribution,
  markCaseCounterNotice,
  markCaseRestored,
  markCounterNotice,
  recordWithheldCase,
  restoreWithheldPost,
  withholdPost,
} from '../posts/repository.js';
import type { Post } from '../posts/repository.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import type { MemberAuth } from '../auth/memberSeat.js';
import {
  InitiativeClosingError,
  InitiativeFrozenError,
  leaveInitiative,
  OrganizerCannotLeaveError,
  ParticipantGoneError,
  setOperatorMute,
} from '../participants/repository.js';
import { afterLeave } from '../participants/routes.js';
import { setInitiativeFrozen, mutateUnlessInitiativeFrozen, mutateUnlessInitiativeClosing, lockHoldVsPushPrune } from '../initiatives/repository.js';
import {
  askReportersOfGroup,
  getMergedReportLogForGroup,
  getTakedownLogForGroup,
  parseCaseLogCursor,
  type CaseLogCursor,
  getReportFollowupActivity,
  getTakedownActivity,
  refsAwaitingAuthorReply,
  memberLocaleFor,
  notifyAuthorOfTakedown,
  replyToAuthorOfTakedown,
} from '../support/repository.js';
import { copyFor, resolveLocale } from '../i18n/locale.js';
import { WITHHELD_POST_RETENTION_DAYS } from '../posts/repository.js';
import { enqueueCloseInitiative } from '../deletion/queue.js';
import { audienceForPost, publishRealtimeEvent, publishSelfChanged } from '../realtime/publish.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import {
  countActiveReportsForReporter,
  createReport,
  decodeReportMeta,
  escalateReportGroup,
  getReportEnforcementState,
  getReportEnforcementStates,
  getReportGroupByRef,
  getContentDekRefsByReportRef,
  getReportTargetByRef,
  listReportClusters,
  listReportGroupsForAdmin,
  readReportGroupResolveState,
  ReportBudgetExceededError,
  reportedPostIdsForViewer,
  resolveReportGroup,
  setReportGroupAdminNote,
  withReportGroupLock,
  DEFAULT_REPORTS_LIMIT,
  MAX_REPORTS_LIMIT,
  REPORT_REASONS,
  REPORT_GROUP_STATUSES,
  type ReportReason,
  type ReportGroupStatus,
} from './repository.js';

const MAX_ADMIN_NOTE = 4000;

const MAX_ACTIVE_REPORTS_PER_MEMBER = 10;

const REASONS: ReportReason[] = REPORT_REASONS;
const MAX_NOTE = 1000;
const askSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } },
  },
} as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CASE_LOG_QUERY = {
  type: 'object',
  additionalProperties: false,
  properties: { before: { type: 'string', maxLength: 128 } },
} as const;

function caseLogBefore(value: string | undefined): CaseLogCursor | null | 'invalid' {
  if (value === undefined) return null;
  return parseCaseLogCursor(value) ?? 'invalid';
}

const reportSchema = {
  body: {
    type: 'object',
    required: ['reason'],
    additionalProperties: false,
    properties: {
      reason: { type: 'string', enum: REASONS },
      note: { type: 'string', maxLength: MAX_NOTE },
      reportedText: { type: 'string', minLength: 1, maxLength: 5000 },
      frankingKey: { type: 'string', pattern: FRANKING_VALUE },
    },
  },
} as const;

const listQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_REPORTS_LIMIT },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
      status: { type: 'string', maxLength: 200 },
      reason: { type: 'string', maxLength: 200 },
      authorRef: { type: 'string', maxLength: 36 },
      initiativeRef: { type: 'string', maxLength: 36 },
      authorNull: { type: 'boolean' },
      awaitingAuthor: { type: 'boolean' },
    },
  },
} as const;

const clustersQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['by'],
    properties: { by: { type: 'string', enum: ['author', 'initiative'] } },
  },
} as const;

function parseCsv<T extends string>(raw: string | undefined, allowed: readonly T[]): T[] {
  if (!raw) return [];
  const set = new Set<string>(allowed);
  return raw.split(',').map((s) => s.trim()).filter((s): s is T => set.has(s));
}

const resolveSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      removePost: { type: 'boolean' },
      withholdPost: { type: 'boolean' },
      withholdNote: { type: 'string', maxLength: 4000 },
      copyrightConfirmed: { type: 'boolean' },
      muteAuthor: { type: 'boolean' },
    },
  },
} as const;

const freezeSchema = {
  body: {
    type: 'object',
    required: ['frozen'],
    additionalProperties: false,
    properties: {
      frozen: { type: 'boolean' },
    },
  },
} as const;

const noteSchema = {
  body: {
    type: 'object',
    required: ['note'],
    additionalProperties: false,
    properties: {
      note: { type: 'string', maxLength: MAX_ADMIN_NOTE },
    },
  },
} as const;

type Queryable = Pool | PoolClient;
type PostAttribution = Awaited<ReturnType<typeof getPostAttribution>>;

// Who a report is about: whoever last edited the text, else the member behind an announcement, else
// the post's author. A departed person resolves to nobody, never to someone else.
function answerableFor(post: Post, attr: PostAttribution): { participantId: string | null; delegated: boolean } {
  if (attr.edited) {
    return { participantId: attr.editedByParticipantId, delegated: true };
  }
  if (attr.actorRecorded) return { participantId: attr.actorParticipantId, delegated: true };
  return { participantId: post.authorParticipantId, delegated: false };
}

// A member cannot report their own words.
async function isOwnPost(db: Queryable, auth: MemberAuth, post: Post, attr: PostAttribution): Promise<boolean> {
  if (attr.edited) {
    return (
      attr.editedByParticipantId !== null &&
      attr.editedByParticipantId === (await memberParticipantId(db, auth, post.initiativeId))
    );
  }
  if (auth.role === 'organizer') {
    if (post.authorType !== 'organizer' || attr.actorRecorded) return false;
    if (post.authorParticipantId === null) return true;
    return post.authorParticipantId === (await memberParticipantId(db, auth, post.initiativeId));
  }
  return (
    (post.authorParticipantId === auth.subjectId && !attr.actorRecorded) ||
    attr.actorParticipantId === auth.subjectId
  );
}

export async function registerReportRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const reportRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'report', limits: REPORT_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // The server cannot read an end-to-end encrypted post, so the reporter's app sends its own copy and a
  // franking key. The server checks them against the tag the author's app stored, and records whether
  // they matched.
  function copyFits(sealed: boolean, body: { reportedText?: string; frankingKey?: string }): boolean {
    return sealed ? body.reportedText !== undefined && body.frankingKey !== undefined : body.reportedText === undefined && body.frankingKey === undefined;
  }
  function copyMatches(post: Post, tag: string | null, authorKey: string | null, body: { reportedText?: string; frankingKey?: string }): boolean {
    const poll = post.type === 'poll';
    const record = poll || post.historySealed ? null : recordWords(post);
    return frankingMatches({
      context: {
        initiativeId: post.initiativeId,
        purpose: poll ? 'poll-question' : (record?.purpose ?? 'post'),
        ...(record ? { place: record.place } : {}),
        channel: post.audience,
        author: sealedAuthor({ authorType: post.authorType, authorHandle: post.authorHandle, authorKey }),
        ...(post.historySealed ? { history: post.createdAt.toISOString() } : {}),
      },
      sealed: (poll ? post.question : post.content) ?? '',
      tag,
      text: body.reportedText ?? '',
      frankingKey: body.frankingKey ?? '',
    });
  }

  // A member reports a post in a channel they can read, even while muted, with at most 10 of their
  // reports open or under review. Refused once the group's closing has begun. The server copies a plain
  // post's text, and an end-to-end encrypted post's report must bring the reporter's own copy.
  app.post<{ Params: { postId: string }; Body: { reason: ReportReason; note?: string; reportedText?: string; frankingKey?: string } }>(
    '/posts/:postId/report',
    { schema: reportSchema, preHandler: [requireAuth(config), reportRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      if (!UUID_RE.test(request.params.postId)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const post = await findPostById(app.db, request.params.postId, app.keyManager, { includeWithheld: false });
      if (!post || post.initiativeId !== auth.initiativeId) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (post.audience === 'leads' && !(await isLead(app.db, auth, post.initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (post.audience === 'verified' && !(await canReadVerified(app.db, app.keyManager, auth, post.initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (!copyFits(post.textSealed === true, request.body)) {
        reply.code(post.textSealed ? 409 : 400);
        return { error: post.textSealed ? 'update_required' : 'reported_text_not_allowed' };
      }
      const asLastSeen = await getPostAttribution(app.db, post.id, app.keyManager);
      if (await isOwnPost(app.db, auth, post, asLastSeen)) {
        reply.code(400);
        return { error: 'cannot_report_own' };
      }
      const reporterParticipantRow = await memberParticipantId(app.db, auth, auth.initiativeId);
      if (!reporterParticipantRow) {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      const alreadyReported = (await reportedPostIdsForViewer(app.db, app.keyManager, reporterParticipantRow)).has(post.id);
      if (!alreadyReported) {
        const active = await countActiveReportsForReporter(app.db, app.keyManager, reporterParticipantRow);
        if (active >= MAX_ACTIVE_REPORTS_PER_MEMBER) {
          reply.code(429);
          return { error: 'too_many_open_reports' };
        }
      }
      // The report is written under the group's row lock, from one reading of the post, so the copied
      // words and their author always come from the same version.
      let newlyReported = false;
      const client = await app.db.connect();
      try {
        await client.query('begin');
        const { rows } = await client.query<{ close_requested_at: Date | null; status: string }>(
          'select close_requested_at, status from initiatives where id = $1 for update',
          [auth.initiativeId],
        );
        const row = rows[0];
        if (!row) {
          await client.query('rollback');
          reply.code(404);
          return { error: 'initiative_not_found' };
        }
        if (row.close_requested_at !== null || row.status === 'closing') {
          await client.query('rollback');
          reply.code(409);
          return { error: 'initiative_closing' };
        }
        const current = await findPostById(client, post.id, app.keyManager, { includeWithheld: true });
        const attribution = current ? await getPostAttribution(client, post.id, app.keyManager) : asLastSeen;
        const reported = current ?? post;
        if (!copyFits(reported.textSealed === true, request.body)) {
          await client.query('rollback');
          reply.code(reported.textSealed ? 409 : 400);
          return { error: reported.textSealed ? 'update_required' : 'reported_text_not_allowed' };
        }
        if (current && (await isOwnPost(client, auth, current, attribution))) {
          await client.query('rollback');
          reply.code(400);
          return { error: 'cannot_report_own' };
        }
        const answerable = answerableFor(reported, attribution);
        ({ newlyReported } = await createReport(client, {
          initiativeId: auth.initiativeId,
          reporterRole: auth.role,
          reporterParticipantId: reporterParticipantRow,
          postId: post.id,
          authorParticipantId: answerable.participantId,
          authorDelegated: answerable.delegated,
          reason: request.body.reason,
          note: request.body.note?.trim() || null,
          snapshotKind: reported.type,
          snapshotBody: reported.textSealed ? request.body.reportedText! : (reported.content ?? reported.question ?? ''),
          snapshotFromReporter: reported.textSealed === true,
          snapshotVerified: reported.textSealed === true && copyMatches(reported, attribution.frankingTag, attribution.authorKey, request.body),
          authorWasLead: attribution.authorLead,
          maxActiveReports: MAX_ACTIVE_REPORTS_PER_MEMBER,
        }, app.keyManager));
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        if (err instanceof ReportBudgetExceededError) {
          reply.code(429);
          return { error: 'too_many_open_reports' };
        }
        throw err;
      } finally {
        client.release();
      }
      // When a report makes a post newly reported, the operators who chose it are emailed that a post was
      // reported, and nothing else.
      if (newlyReported) {
        await enqueueOperatorAlert(app.notificationQueue, 'report').catch((err) => app.log.warn({ err }, 'operator alert not queued'));
      }
      reply.code(201);
      return { ok: true };
    },
  );

  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) return;

  const authGate = requireAdmin(admin);
  const adminWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-write', limits: WRITE_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);

  // The review queue, read through the operator console's database role. The web server adds yes-or-no
  // enforcement state, reply counts and the decrypted text and notes, keyed by the case reference.
  // Each read is logged, and opening an author's or a group's cluster is logged as such.
  app.get<{
    Querystring: {
      limit?: number;
      offset?: number;
      status?: string;
      reason?: string;
      authorRef?: string;
      initiativeRef?: string;
      authorNull?: boolean;
      awaitingAuthor?: boolean;
    };
  }>(
    '/admin/reports',
    { schema: listQuerySchema, preHandler: authGate },
    async (request) => {
      const authorRef = request.query.authorRef && UUID_RE.test(request.query.authorRef) ? request.query.authorRef : undefined;
      const initiativeRef =
        request.query.initiativeRef && UUID_RE.test(request.query.initiativeRef) ? request.query.initiativeRef : undefined;
      const authorNull = request.query.authorNull === true;
      const awaitingAuthor = request.query.awaitingAuthor === true;
      const { reports, hasMore } = await listReportGroupsForAdmin(adminDb, {
        limit: request.query.limit ?? DEFAULT_REPORTS_LIMIT,
        offset: request.query.offset ?? 0,
        statuses: parseCsv<ReportGroupStatus>(request.query.status, REPORT_GROUP_STATUSES),
        reasons: parseCsv<ReportReason>(request.query.reason, REPORT_REASONS),
        refs: awaitingAuthor ? await refsAwaitingAuthorReply(app.db) : undefined,
        authorRef,
        initiativeRef,
        authorNull,
      });
      const refs = reports.map((r) => r.ref);
      const [states, dekRefs, followups, takedowns] = await Promise.all([
        getReportEnforcementStates(app.db, refs),
        getContentDekRefsByReportRef(app.db, refs),
        getReportFollowupActivity(app.db, refs),
        getTakedownActivity(app.db, refs),
      ]);
      const enriched = await Promise.all(
        reports.map(async ({ snapshotBodyEnc, notesEnc, adminNoteEnc, metaEnc, ...r }) => {
          const dekRef = dekRefs.get(r.ref);
          const unwrap = (buf: Buffer) =>
            dekRef ? app.keyManager.unwrapDek(dekRef, buf).catch(() => '[unavailable]') : Promise.resolve('[unavailable]');
          const snapshotBody = snapshotBodyEnc ? await unwrap(snapshotBodyEnc) : '';
          const notes = await Promise.all(notesEnc.map(unwrap));
          const adminNote = adminNoteEnc ? await unwrap(adminNoteEnc) : null;
          const { snapshotKind, resolution, authorWasLead, snapshotFromReporter, snapshotVerified } = await decodeReportMeta(unwrap, metaEnc);
          return {
            ...r,
            snapshotKind,
            resolution,
            authorWasLead,
            snapshotBody,
            snapshotFromReporter: snapshotFromReporter === true,
            ...(snapshotFromReporter === true ? { snapshotVerified: snapshotVerified === true } : {}),
            notes,
            adminNote,
            ...(states.get(r.ref) ?? {
              frozen: false,
              postRemoved: false,
              authorMutable: false,
              authorMuted: false,
              authorIsLead: false,
              postWithheld: false,
              counterNoticeFiled: false,
              counterNoticeAt: null,
            }),
            followup: followups.get(r.ref) ?? { replies: 0, lastReplyAt: null, asked: false },
            takedown: takedowns.get(r.ref) ?? { replies: 0, lastReplyAt: null, awaitingTeam: false },
          };
        }),
      );
      if (request.admin) {
        const path = authorRef
          ? '/admin/reports?cluster=author'
          : initiativeRef
            ? '/admin/reports?cluster=initiative'
            : '/admin/reports';
        await logAdminAccess(adminDb, request.admin.adminId, path, 200).catch(() => undefined);
      }
      return { reports: enriched, hasMore };
    },
  );

  // Report counts per author token or per group token. Each read is logged.
  app.get<{ Querystring: { by: 'author' | 'initiative' } }>(
    '/admin/reports/clusters',
    { schema: clustersQuerySchema, preHandler: authGate },
    async (request) => {
      const clusters = await listReportClusters(adminDb, request.query.by);
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, `/admin/reports/clusters?by=${request.query.by}`, 200).catch(
          () => undefined,
        );
      }
      return { clusters };
    },
  );

  // One case by its reference, with the same details as the queue. Each read is logged.
  app.get<{ Params: { ref: string } }>('/admin/reports/:ref', { preHandler: authGate }, async (request, reply) => {
    if (!UUID_RE.test(request.params.ref)) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const group = await getReportGroupByRef(adminDb, request.params.ref);
    if (!group) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const [state, dekRefs, followups, takedowns] = await Promise.all([
      getReportEnforcementState(app.db, group.ref),
      getContentDekRefsByReportRef(app.db, [group.ref]),
      getReportFollowupActivity(app.db, [group.ref]),
      getTakedownActivity(app.db, [group.ref]),
    ]);
    const { snapshotBodyEnc, notesEnc, adminNoteEnc, metaEnc, ...groupRest } = group;
    const dekRef = dekRefs.get(group.ref);
    const unwrap = (buf: Buffer) =>
      dekRef ? app.keyManager.unwrapDek(dekRef, buf).catch(() => '[unavailable]') : Promise.resolve('[unavailable]');
    const snapshotBody = snapshotBodyEnc ? await unwrap(snapshotBodyEnc) : '';
    const notes = await Promise.all(notesEnc.map(unwrap));
    const adminNote = adminNoteEnc ? await unwrap(adminNoteEnc) : null;
    const { snapshotKind, resolution, authorWasLead, snapshotFromReporter, snapshotVerified } = await decodeReportMeta(unwrap, metaEnc);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref', 200).catch(() => undefined);
    }
    return {
      report: {
        ...groupRest,
        snapshotKind,
        resolution,
        authorWasLead,
        snapshotBody,
        snapshotFromReporter: snapshotFromReporter === true,
        ...(snapshotFromReporter === true ? { snapshotVerified: snapshotVerified === true } : {}),
        notes,
        adminNote,
        ...(state ?? {
              frozen: false,
              postRemoved: false,
              authorMutable: false,
              authorMuted: false,
              authorIsLead: false,
              postWithheld: false,
              counterNoticeFiled: false,
              counterNoticeAt: null,
            }),
        followup: followups.get(group.ref) ?? { replies: 0, lastReplyAt: null, asked: false },
        takedown: takedowns.get(group.ref) ?? { replies: 0, lastReplyAt: null, awaitingTeam: false },
      },
    };
  });

  // Resolves a case: dismiss it, remove the post, withhold it, or mute its author. The target is found
  // on the web server and never returned. A frozen group and one under a legal hold get the same refusal.
  app.post<{
    Params: { ref: string };
    Body: {
      removePost?: boolean;
      withholdPost?: boolean;
      withholdNote?: string;
      copyrightConfirmed?: boolean;
      muteAuthor?: boolean;
    };
  }>(
    '/admin/reports/:ref/resolve',
    { schema: resolveSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const ref = request.params.ref;
      const { removePost, withholdPost: withhold, muteAuthor } = request.body;
      // Withholding answers a copyright notice, and the operator must confirm one. A post someone
      // reported for copyright can be withheld, which can be undone, but not removed.
      if (withhold === true && request.body.copyrightConfirmed !== true) {
        reply.code(400);
        return { error: 'copyright_confirmation_required' };
      }
      const withholdNote = request.body.withholdNote?.trim() || undefined;
      const notifier = withhold === true ? await getAdminProfile(adminDb, request.admin!.adminId) : null;
      const outcome = await withReportGroupLock(app.db, ref, async (client) => {
        const st = await readReportGroupResolveState(client, ref);
        if (!st.exists) return { kind: 'not_found' as const };
        if (!st.hasUnresolved) return { kind: 'already_resolved' as const };
        if (st.frozen) return { kind: 'frozen' as const };
        if (removePost === true && st.hasCopyrightReason) return { kind: 'copyright_remove_refused' as const };
        if (removePost === true && withhold === true) return { kind: 'conflicting_actions' as const };
        if (st.initiativeId) {
          const held = await client.query<{ frozen: boolean; legal_hold: boolean }>(
            'select frozen, legal_hold from initiatives where id = $1 for update',
            [st.initiativeId],
          );
          if (held.rows[0]?.frozen || held.rows[0]?.legal_hold) return { kind: 'frozen' as const };
        }
        const actions: string[] = [];
        let postDeleted = false;
        let postWithheld = false;
        let authorNotified = false;
        let postAudience: PostAudience = 'all';
        if (removePost === true && st.postId) {
          const channel = await client.query<{ audience: PostAudience }>(
            'select audience from posts where id = $1',
            [st.postId],
          );
          postAudience = channel.rows[0]?.audience ?? 'all';
          postDeleted = await deletePost(client, st.postId);
          actions.push('content_removed');
        }
        // Withholding hides the post from every member and keeps it. On the first withhold the author is
        // told in a thread about this case, in their language, with any notice the operator forwards. The
        // operator learns only whether that worked.
        if (withhold === true && st.postId) {
          const channel = await client.query<{ audience: PostAudience }>(
            'select audience from posts where id = $1',
            [st.postId],
          );
          postAudience = channel.rows[0]?.audience ?? 'all';
          postWithheld = await withholdPost(client, st.postId);
          await recordWithheldCase(client, ref, st.initiativeId!, st.postId);
          actions.push('content_withheld');
          if (postWithheld && notifier && st.authorParticipantId) {
            const locale = resolveLocale(await memberLocaleFor(client, st.authorParticipantId));
            const notice = copyFor(locale).support.postWithheld(ref, WITHHELD_POST_RETENTION_DAYS, withholdNote);
            const sent = await notifyAuthorOfTakedown(
              client,
              {
                initiativeId: st.initiativeId!,
                participantId: st.authorParticipantId,
                ownerRole: st.authorIsOrganizerSeat ? 'organizer' : 'participant',
                groupRef: ref,
              },
              notice,
              {
                id: request.admin!.adminId,
                displayName: notifier.supportDisplayName,
                avatar: notifier.supportAvatar,
                emblemColor: notifier.supportEmblemColor,
              },
              app.keyManager,
            );
            authorNotified = sent !== null;
          }
        }
        // A mute set here cannot be lifted by the organizers, and carries the case reference.
        if (muteAuthor === true && st.muteTargetParticipantId) {
          await setOperatorMute(client, st.muteTargetParticipantId, { muted: true, caseRef: ref });
          actions.push('author_muted');
        }
        await resolveReportGroup(client, ref, actions.length ? actions.join('+') : 'dismissed', app.keyManager);
        return {
          kind: 'resolved' as const,
          postDeleted,
          postWithheld,
          authorNotified,
          postId: st.postId,
          postAudience,
          initiativeId: st.initiativeId!,
          mutedParticipantId: muteAuthor === true && st.muteTargetParticipantId ? st.muteTargetParticipantId : null,
        };
      });

      if (outcome.kind === 'not_found') {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (outcome.kind === 'already_resolved') {
        reply.code(409);
        return { error: 'report_already_resolved' };
      }
      if (outcome.kind === 'frozen') {
        reply.code(409);
        return { error: 'report_frozen' };
      }
      if (outcome.kind === 'copyright_remove_refused') {
        reply.code(409);
        return { error: 'copyright_requires_withhold' };
      }
      if (outcome.kind === 'conflicting_actions') {
        reply.code(400);
        return { error: 'conflicting_actions' };
      }
      // Feeds are told to drop a removed or withheld post, only in the channel it was in.
      if ((outcome.postDeleted || outcome.postWithheld) && outcome.postId) {
        await publishRealtimeEvent(app.redis, outcome.initiativeId, { type: 'post_deleted', postId: outcome.postId }, audienceForPost(outcome.postAudience)).catch(
          (err: unknown) => request.log.error({ err }, 'report resolve: post_deleted broadcast failed after commit'),
        );
      }
      if (outcome.mutedParticipantId) await publishSelfChanged(app.redis, request.log, outcome.mutedParticipantId, 'an operator mute', app.db);
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/resolve', 200).catch(() => undefined);
      }
      return outcome.postWithheld ? { ok: true, authorNotified: outcome.authorNotified } : { ok: true };
    },
  );

  // Puts a withheld post back for members. Refused while the group is frozen or under a legal hold, or
  // when the post has been destroyed. Logged.
  app.post<{ Params: { ref: string } }>(
    '/admin/reports/:ref/restore-post',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const ref = request.params.ref;
      const outcome = await withReportGroupLock(app.db, ref, async (client) => {
        const st = await readReportGroupResolveState(client, ref);
        if (!st.exists) return { kind: 'not_found' as const };
        if (!st.postId) return { kind: 'post_gone' as const };
        if (st.initiativeId) {
          const held = await client.query<{ frozen: boolean; legal_hold: boolean }>(
            'select frozen, legal_hold from initiatives where id = $1 for update',
            [st.initiativeId],
          );
          if (held.rows[0]?.frozen || held.rows[0]?.legal_hold) return { kind: 'frozen' as const };
        }
        const back = await restoreWithheldPost(client, st.postId);
        await markCaseRestored(client, request.params.ref);
        return { kind: 'done' as const, restored: back !== null, back, postId: st.postId, initiativeId: st.initiativeId };
      });
      if (outcome.kind === 'not_found') {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (outcome.kind === 'post_gone') {
        reply.code(409);
        return { error: 'post_already_destroyed' };
      }
      if (outcome.kind === 'frozen') {
        reply.code(409);
        return { error: 'report_frozen' };
      }
      if (outcome.back && outcome.initiativeId) {
        const event = { type: 'post_restored' as const, postId: outcome.postId, createdAt: outcome.back.createdAt.toISOString(), audience: outcome.back.audience };
        await publishRealtimeEvent(app.redis, outcome.initiativeId, event, audienceForPost(outcome.back.audience)).catch((err: unknown) =>
          request.log.error({ err }, 'restore: post_restored broadcast failed after commit'),
        );
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/restore-post', 200).catch(() => undefined);
      }
      return { ok: true, restored: outcome.restored };
    },
  );

  // Records that a counter-notification was filed, which keeps a withheld post from being deleted when
  // its retention period ends. It cannot be undone here, and is refused while the group is frozen or
  // under a legal hold. Logged.
  app.post<{ Params: { ref: string } }>(
    '/admin/reports/:ref/counter-notice',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const ref = request.params.ref;
      const outcome = await withReportGroupLock(app.db, ref, async (client) => {
        const st = await readReportGroupResolveState(client, ref);
        if (!st.exists) return { kind: 'not_found' as const };
        if (!st.postId) return { kind: 'post_gone' as const };
        if (!st.postWithheld) return { kind: 'not_withheld' as const };
        if (st.initiativeId) {
          const held = await client.query<{ frozen: boolean; legal_hold: boolean }>(
            'select frozen, legal_hold from initiatives where id = $1 for update',
            [st.initiativeId],
          );
          if (held.rows[0]?.frozen || held.rows[0]?.legal_hold) return { kind: 'frozen' as const };
        }
        const marked = await markCounterNotice(client, st.postId);
        await markCaseCounterNotice(client, request.params.ref);
        return { kind: 'done' as const, marked };
      });
      if (outcome.kind === 'not_found') {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (outcome.kind === 'post_gone') {
        reply.code(409);
        return { error: 'post_already_destroyed' };
      }
      if (outcome.kind === 'not_withheld') {
        reply.code(409);
        return { error: 'post_not_withheld' };
      }
      if (outcome.kind === 'frozen') {
        reply.code(409);
        return { error: 'report_frozen' };
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/counter-notice', 200).catch(() => undefined);
      }
      return { ok: true, marked: outcome.marked };
    },
  );

  // Lifts an operator mute. Refused while the group is frozen, under a legal hold or closing. Logged.
  app.post<{ Params: { ref: string } }>(
    '/admin/reports/:ref/unmute-author',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const target = await getReportTargetByRef(app.db, request.params.ref);
      if (!target) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (target.muteTargetParticipantId) {
        const authorId = target.muteTargetParticipantId;
        const outcome = await mutateUnlessInitiativeFrozen(app.db, target.initiativeId, (client) =>
          setOperatorMute(client, authorId, { muted: false }),
        );
        if (outcome === 'frozen') {
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        if (outcome) await publishSelfChanged(app.redis, request.log, authorId, 'an operator unmute', app.db);
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/unmute-author', 200).catch(() => undefined);
      }
      return { ok: true };
    },
  );

  // Removes the reported author from the group, deleting their account as if they had left, and makes a
  // new group key due. Never the organizer, and never while the group is frozen, held or closing. The
  // operator learns only the outcome.
  app.post<{ Params: { ref: string } }>(
    '/admin/reports/:ref/remove-author',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const target = await getReportTargetByRef(app.db, request.params.ref);
      if (!target) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const participantId = target.muteTargetParticipantId;
      if (!participantId) {
        reply.code(409);
        return { error: 'author_gone' };
      }
      let impact;
      try {
        impact = await leaveInitiative(app.db, participantId, app.keyManager, { refuseWhileClosing: true, refuseIfGone: true, renewGroupKeyNow: true });
      } catch (err) {
        if (err instanceof ParticipantGoneError) {
          reply.code(409);
          return { error: 'author_gone' };
        }
        if (err instanceof OrganizerCannotLeaveError) {
          reply.code(409);
          return { error: 'organizer_cannot_be_removed' };
        }
        if (err instanceof InitiativeFrozenError) {
          reply.code(409);
          return { error: 'initiative_frozen' };
        }
        if (err instanceof InitiativeClosingError) {
          reply.code(409);
          return { error: 'initiative_closing' };
        }
        throw err;
      }
      await afterLeave(app, target.initiativeId, participantId, impact);
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/remove-author', 200).catch(() => undefined);
      }
      return { ok: true };
    },
  );

  // Freezes or unfreezes posting in the whole group, which cannot stop a close already under way. A freeze
  // moves the case under review, except under a legal hold, when the answer says only it is preserved.
  // Unfreezing resumes a requested close unless a legal hold is on.
  app.post<{ Params: { ref: string }; Body: { frozen: boolean } }>(
    '/admin/reports/:ref/freeze',
    { schema: freezeSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const ref = request.params.ref;
      const frozen = request.body.frozen === true;
      let resumeCloseId: string | null = null;
      const result = await withReportGroupLock(
        app.db,
        ref,
        async (client): Promise<'ok' | 'ok_hold_no_escalate' | 'not_found' | 'too_late'> => {
        const target = await getReportTargetByRef(client, ref);
        if (!target) return 'not_found';
        await lockHoldVsPushPrune(client, target.initiativeId);
        const cur = await client.query<{ status: string; close_requested_at: Date | null; legal_hold: boolean }>(
          'select status, close_requested_at, legal_hold from initiatives where id = $1 for update',
          [target.initiativeId],
        );
        const st = cur.rows[0];
        if (!st) return 'not_found';
        if (frozen) {
          if (st.status === 'closing') return 'too_late';
          const ok = await setInitiativeFrozen(client, target.initiativeId, { frozen: true, caseRef: ref });
          if (!ok) return 'not_found';
          if (st.legal_hold) return 'ok_hold_no_escalate';
          await escalateReportGroup(client, ref);
        } else {
          const ok = await setInitiativeFrozen(client, target.initiativeId, { frozen: false });
          if (!ok) return 'not_found';
          if (st.close_requested_at && !st.legal_hold) resumeCloseId = target.initiativeId;
        }
          return 'ok';
        },
      );
      if (result === 'not_found') {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (result === 'too_late') {
        reply.code(409);
        return { error: 'close_in_progress' };
      }
      if (resumeCloseId) {
        await enqueueCloseInitiative(app.closeInitiativeQueue, { initiativeId: resumeCloseId }, 0);
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/freeze', 200).catch(() => undefined);
      }
      if (result === 'ok_hold_no_escalate') return { ok: true, reportEscalationSkipped: 'preserved' as const };
      return { ok: true };
    },
  );

  // The case's enforcement state, for the console's controls. Not logged.
  app.get<{ Params: { ref: string } }>(
    '/admin/reports/:ref/status',
    { preHandler: authGate },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const state = await getReportEnforcementState(app.db, request.params.ref);
      if (!state) {
        reply.code(404);
        return { error: 'not_found' };
      }
      return state;
    },
  );

  // Saves the operator's private note on a case, encrypted with the group's content key. Refused while
  // the group is frozen, under a legal hold or closing.
  app.patch<{ Params: { ref: string }; Body: { note: string } }>(
    '/admin/reports/:ref/note',
    { schema: noteSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const target = await getReportTargetByRef(app.db, request.params.ref);
      if (!target) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, target.initiativeId, (client) =>
        setReportGroupAdminNote(client, request.params.ref, request.body.note, app.keyManager),
      );
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(409);
        return { error: 'case_has_no_reports' };
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/reports/:ref/note', 200).catch(() => undefined);
      }
      return { ok: true };
    },
  );

  // Asking the reporters: one question goes to each reporter of the post, in their own report thread, and
  // the operator learns only how many it reached. Refused once the group's closing has begun.

  app.post<{ Params: { ref: string }; Body: { body: string } }>(
    '/admin/reports/:ref/ask',
    { schema: askSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      const target = await getReportTargetByRef(app.db, request.params.ref);
      if (!target) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const profile = await getAdminProfile(adminDb, request.admin!.adminId);
      const outcome = await mutateUnlessInitiativeClosing(app.db, target.initiativeId, (client) =>
        askReportersOfGroup(
          client,
          request.params.ref,
          body,
          {
            id: request.admin!.adminId,
            displayName: profile?.supportDisplayName ?? null,
            avatar: profile?.supportAvatar ?? null,
            emblemColor: profile?.supportEmblemColor ?? null,
          },
          app.keyManager,
        ),
      );
      if (outcome === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (outcome.delivered === 0) {
        reply.code(409);
        return { error: 'no_reachable_reporters' };
      }
      await logAdminAccess(adminDb, request.admin!.adminId, '/admin/reports/:ref/ask', 201).catch(() => undefined);
      reply.code(201);
      return { delivered: outcome.delivered };
    },
  );

  // The reporters' answers merged in time order, a page at a time, each answer marked only as a member's,
  // never as which reporter's. Not logged.
  app.get<{ Params: { ref: string }; Querystring: { before?: string } }>(
    '/admin/reports/:ref/followup',
    { preHandler: authGate, schema: { querystring: CASE_LOG_QUERY } },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const before = caseLogBefore(request.query.before);
      if (before === 'invalid') {
        reply.code(400);
        return { error: 'invalid_cursor' };
      }
      return getMergedReportLogForGroup(app.db, request.params.ref, app.keyManager, { before });
    },
  );

  // The author's thread about the case, kept apart from the reporters'. Not logged.
  app.get<{ Params: { ref: string }; Querystring: { before?: string } }>(
    '/admin/reports/:ref/takedown',
    { preHandler: authGate, schema: { querystring: CASE_LOG_QUERY } },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const before = caseLogBefore(request.query.before);
      if (before === 'invalid') {
        reply.code(400);
        return { error: 'invalid_cursor' };
      }
      return getTakedownLogForGroup(app.db, request.params.ref, app.keyManager, { before });
    },
  );

  // Answers the author in that thread. Refused once the group's closing has begun, or if the post was
  // never withheld. Logged.
  app.post<{ Params: { ref: string }; Body: { body: string } }>(
    '/admin/reports/:ref/takedown',
    { schema: askSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.ref)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      const target = await getReportTargetByRef(app.db, request.params.ref);
      if (!target) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const profile = await getAdminProfile(adminDb, request.admin!.adminId);
      const sent = await mutateUnlessInitiativeClosing(app.db, target.initiativeId, (client) =>
        replyToAuthorOfTakedown(
          client,
          request.params.ref,
          body,
          {
            id: request.admin!.adminId,
            displayName: profile?.supportDisplayName ?? null,
            avatar: profile?.supportAvatar ?? null,
            emblemColor: profile?.supportEmblemColor ?? null,
          },
          app.keyManager,
        ),
      );
      if (sent === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (sent === null) {
        reply.code(409);
        return { error: 'post_not_withheld' };
      }
      await logAdminAccess(adminDb, request.admin!.adminId, '/admin/reports/:ref/takedown', 201).catch(() => undefined);
      reply.code(201);
      return { message: sent };
    },
  );
}
