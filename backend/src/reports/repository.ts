// Reports of posts and their review by the operators. A report names its group, post, author and reason,
// and its filer by a keyed fingerprint. The filer's note, a copy of the reported text and its details are
// encrypted with the group's content key. The operator console sees them only through opaque references.
import type { Pool, PoolClient } from 'pg';
import { answerSeat, seatLink, type AnswerKeyManager, type AnswerSeat } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;

// A report's details, encrypted as one blob: the kind of post, the outcome, whether the author held
// organizing authority when they wrote it, and for an end-to-end encrypted post, that the copy came
// from the reporter and whether it matched the author's words.
export interface ReportMeta {
  snapshotKind: string;
  resolution: string | null;
  authorWasLead: boolean | null;
  snapshotFromReporter?: true;
  snapshotVerified?: boolean;
}

export async function decodeReportMeta(decrypt: (buf: Buffer) => Promise<string>, enc: Buffer | null): Promise<ReportMeta> {
  const absent: ReportMeta = { snapshotKind: 'unknown', resolution: null, authorWasLead: null };
  if (!enc) return absent;
  try {
    const m = JSON.parse(await decrypt(enc)) as {
      snapshotKind?: unknown;
      resolution?: unknown;
      authorWasLead?: unknown;
      snapshotFromReporter?: unknown;
      snapshotVerified?: unknown;
    };
    return {
      snapshotKind: typeof m?.snapshotKind === 'string' ? m.snapshotKind : 'unknown',
      resolution: typeof m?.resolution === 'string' ? m.resolution : null,
      authorWasLead: typeof m?.authorWasLead === 'boolean' ? m.authorWasLead : null,
      ...(m?.snapshotFromReporter === true ? { snapshotFromReporter: true as const } : {}),
      ...(m?.snapshotFromReporter === true && typeof m.snapshotVerified === 'boolean' ? { snapshotVerified: m.snapshotVerified } : {}),
    };
  } catch {
    return absent;
  }
}

export type ReportReason = 'illegal_csam' | 'illegal_other' | 'harassment' | 'copyright' | 'spam' | 'other';
export type ReportReporterRole = 'participant' | 'organizer';
export type ReportStatus = 'open' | 'escalated' | 'resolved';
export type ReportGroupStatus = 'open' | 'recheck' | 'escalated' | 'resolved';

export const DEFAULT_REPORTS_LIMIT = 100;
export const MAX_REPORTS_LIMIT = 200;
export const REPORT_GROUP_STATUSES: ReportGroupStatus[] = ['open', 'recheck', 'escalated', 'resolved'];
export const REPORT_REASONS: ReportReason[] = ['illegal_csam', 'illegal_other', 'harassment', 'copyright', 'spam', 'other'];

const GROUP_STATUS_SQL = `
  case
    when bool_or(status = 'escalated') then 'escalated'
    when bool_or(status = 'open') and bool_or(status = 'resolved') then 'recheck'
    when bool_or(status = 'open') then 'open'
    else 'resolved'
  end`;

// What the operator sees of a reported post: its reports folded into one entry under an opaque
// reference, with reasons, counts and times, and random tokens shared by reports about the same author
// or in the same group. The text and notes arrive encrypted and are decrypted by the web server.
export interface AdminReportGroup {
  ref: string;
  status: ReportGroupStatus;
  reasons: ReportReason[];
  notesEnc: Buffer[];
  reportCount: number;
  snapshotBodyEnc: Buffer | null;
  adminNoteEnc: Buffer | null;
  metaEnc: Buffer | null;
  firstReportedAt: string;
  lastReportedAt: string;
  authorRef: string | null;
  initiativeRef: string | null;
  authorPostCount: number;
  initiativePostCount: number;
  organizerPostCount: number;
}

export interface CreateReportInput {
  initiativeId: string;
  reporterRole: ReportReporterRole;
  reporterParticipantId: string;
  postId: string;
  authorParticipantId: string | null;
  reason: ReportReason;
  note: string | null;
  snapshotKind: string;
  snapshotBody: string;
  snapshotFromReporter?: boolean;
  snapshotVerified?: boolean;
  authorWasLead: boolean | null;
  authorDelegated?: boolean;
  maxActiveReports?: number;
}

export class ReportBudgetExceededError extends Error {
  constructor() {
    super('report budget exceeded');
    this.name = 'ReportBudgetExceededError';
  }
}

// Files a report. The copy of the text, the reporter's note and the details are encrypted with the
// group's content key. Reports in one group are filed one at a time, and the limit on a member's open
// reports is checked under the same lock.
export async function createReport(
  client: Queryable,
  input: CreateReportInput,
  km: { wrapDek(dekRef: string, plaintext: string): Promise<Buffer> } & AnswerKeyManager,
): Promise<{ newlyReported: boolean }> {
  const dekRes = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [input.initiativeId],
  );
  const contentDekRef = dekRes.rows[0]?.content_dek_ref;
  if (!contentDekRef) throw new Error('No content DEK ref for initiative');
  const snapshotBodyEnc = await km.wrapDek(contentDekRef, input.snapshotBody);
  const noteEnc = input.note ? await km.wrapDek(contentDekRef, input.note) : null;
  const metaEnc = await km.wrapDek(
    contentDekRef,
    JSON.stringify({
      snapshotKind: input.snapshotKind,
      resolution: null,
      authorWasLead: input.authorWasLead,
      ...(input.snapshotFromReporter ? { snapshotFromReporter: true as const, snapshotVerified: input.snapshotVerified === true } : {}),
    } satisfies ReportMeta),
  );
  const params = [
    input.initiativeId,
    input.reporterParticipantId,
    input.reporterRole,
    input.postId,
    input.authorParticipantId,
    input.reason,
    noteEnc,
    metaEnc,
    snapshotBodyEnc,
    input.authorDelegated === true,
  ];
  const insert = (c: Queryable, postRef: string, reporterLink: string) =>
    c.query(
      `insert into reports
         (initiative_id, reporter_participant_id, reporter_role, post_id, author_participant_id,
          author_identified,
          reason, note_enc, meta_enc, snapshot_body_enc, post_ref, author_ref, initiative_ref, reporter_link)
       values ($1, $2, $3, (select id from posts where id = $4), (select id from participants where id = $5),
         $5 is not null,
         $6, $7, $8, $9,
         $11::uuid,
         case when $5::uuid is not null
                then coalesce((select author_ref from reports where author_participant_id = $5 limit 1), gen_random_uuid())
              when $10::boolean
                then coalesce((select author_ref from reports where post_id = $4 and author_ref is not null limit 1), gen_random_uuid())
              else null end,
         coalesce((select initiative_ref from reports where initiative_id = $1 limit 1), gen_random_uuid()),
         $12)
       on conflict do nothing`,
      [...params.slice(0, 1), null, ...params.slice(2), postRef, reporterLink],
    );

  const runLocked = async (c: PoolClient) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`report_ref:${input.initiativeId}`]);
    const { rows: refRows } = await c.query<{ ref: string }>(
      'select coalesce((select post_ref from reports where post_id = $1 limit 1), gen_random_uuid()) as ref',
      [input.postId],
    );
    const postRef = refRows[0]!.ref;
    const seat = await answerSeat(c, km, input.reporterParticipantId);
    if (!seat || seat.initiativeId !== input.initiativeId) throw new Error('report by a member of another group');
    const reporterLink = seatLink(seat, 'report', postRef);
    if (input.maxActiveReports != null) {
      const already = await c.query(
        'select 1 from reports where post_id = $2 and (reporter_participant_id = $1 or reporter_link = $3) limit 1',
        [input.reporterParticipantId, input.postId, reporterLink],
      );
      if (already.rowCount === 0) {
        const active = await countActiveReportsForReporter(c, km, input.reporterParticipantId);
        if (active >= input.maxActiveReports) {
          throw new ReportBudgetExceededError();
        }
      }
    }
    await c.query('update reports set reporter_link = $3, reporter_participant_id = null where post_id = $2 and reporter_participant_id = $1', [
      input.reporterParticipantId,
      input.postId,
      reporterLink,
    ]);
    const { rowCount: openBefore } = await c.query(
      "select 1 from reports where post_ref = $1 and status in ('open', 'escalated') limit 1",
      [postRef],
    );
    const { rowCount: added } = await insert(c, postRef, reporterLink);
    return { newlyReported: openBefore === 0 && added === 1 };
  };

  if ('release' in client && typeof (client as PoolClient).release === 'function') {
    return runLocked(client as PoolClient);
  }
  const c = await (client as Pool).connect();
  try {
    await c.query('begin');
    const outcome = await runLocked(c);
    await c.query('commit');
    return outcome;
  } catch (err) {
    await c.query('rollback');
    throw err;
  } finally {
    c.release();
  }
}

interface GroupRow {
  ref: string;
  status: ReportGroupStatus;
  reasons: ReportReason[];
  notes_enc: Buffer[];
  report_count: number;
  snapshot_body_enc: Buffer | null;
  admin_note_enc: Buffer | null;
  meta_enc: Buffer | null;
  first_reported: Date;
  last_reported: Date;
  author_ref: string | null;
  initiative_ref: string | null;
  author_post_count: number;
  initiative_post_count: number;
  organizer_post_count: number;
}

function toGroup(r: GroupRow): AdminReportGroup {
  return {
    ref: r.ref,
    status: r.status,
    reasons: r.reasons,
    notesEnc: r.notes_enc ?? [],
    reportCount: Number(r.report_count),
    snapshotBodyEnc: r.snapshot_body_enc,
    adminNoteEnc: r.admin_note_enc,
    metaEnc: r.meta_enc,
    firstReportedAt: r.first_reported.toISOString(),
    lastReportedAt: r.last_reported.toISOString(),
    authorRef: r.author_ref,
    initiativeRef: r.initiative_ref,
    authorPostCount: r.author_ref ? Number(r.author_post_count) : 1,
    initiativePostCount: r.initiative_ref ? Number(r.initiative_post_count) : 0,
    organizerPostCount: r.initiative_ref ? Number(r.organizer_post_count) : 0,
  };
}

// The review queue, through the operator console's database role, which can read a report's reference
// tokens, reason, status, times and ciphertext, but not who reported, which post, its author or group.
// A withheld case whose reports are all gone is listed with only its reference and time.
export async function listReportGroupsForAdmin(
  client: Queryable,
  opts?: {
    limit?: number;
    offset?: number;
    statuses?: ReportGroupStatus[];
    reasons?: ReportReason[];
    refs?: string[];
    authorRef?: string;
    initiativeRef?: string;
    authorNull?: boolean;
    ref?: string;
  },
): Promise<{ reports: AdminReportGroup[]; hasMore: boolean }> {
  const limit = opts?.limit ?? DEFAULT_REPORTS_LIMIT;
  const offset = opts?.offset ?? 0;

  const where: string[] = [];
  const params: unknown[] = [limit + 1, offset];
  if (opts?.statuses && opts.statuses.length > 0) {
    params.push(opts.statuses);
    where.push(`g.status = any($${params.length}::text[])`);
  }
  if (opts?.reasons && opts.reasons.length > 0) {
    params.push(opts.reasons);
    where.push(`g.reasons && $${params.length}::text[]`);
  }
  if (opts?.refs) {
    params.push(opts.refs);
    where.push(`g.ref = any($${params.length}::uuid[])`);
  }
  if (opts?.authorRef) {
    params.push(opts.authorRef);
    where.push(`g.author_ref = $${params.length}`);
  }
  if (opts?.initiativeRef) {
    params.push(opts.initiativeRef);
    where.push(`g.initiative_ref = $${params.length}`);
  }
  if (opts?.authorNull) {
    where.push(`g.author_ref is null and g.initiative_ref is not null`);
  }
  if (opts?.ref) {
    params.push(opts.ref);
    where.push(`g.ref = $${params.length}`);
  }
  const whereSql = where.length ? `where ${where.join(' and ')}` : '';

  const { rows } = await client.query<GroupRow>(
    `select * from (
       select grp.*,
              count(*) over (partition by grp.author_ref) as author_post_count,
              count(*) over (partition by grp.initiative_ref) as initiative_post_count,
              count(*) filter (where grp.author_ref is null) over (partition by grp.initiative_ref) as organizer_post_count
       from (
         select post_ref as ref,
                (array_agg(author_ref))[1] as author_ref,
                (array_agg(initiative_ref))[1] as initiative_ref,
                ${GROUP_STATUS_SQL} as status,
                array_agg(reason order by created_at) as reasons,
                array_remove(array_agg(note_enc order by created_at), null) as notes_enc,
                count(*)::int as report_count,
                (array_agg(snapshot_body_enc order by created_at desc))[1] as snapshot_body_enc,
                (array_agg(admin_note_enc order by created_at desc))[1] as admin_note_enc,
                (array_agg(meta_enc order by resolved_at desc nulls last, created_at desc))[1] as meta_enc,
                min(created_at) as first_reported,
                max(created_at) as last_reported
         from reports
         group by post_ref
         union all
         select wc.post_ref as ref,
                null::uuid as author_ref,
                null::uuid as initiative_ref,
                'resolved' as status,
                '{}'::text[] as reasons,
                '{}'::bytea[] as notes_enc,
                0 as report_count,
                null::bytea as snapshot_body_enc,
                null::bytea as admin_note_enc,
                null::bytea as meta_enc,
                wc.withheld_at as first_reported,
                wc.withheld_at as last_reported
           from withheld_cases wc
          where not exists (select 1 from reports r where r.post_ref = wc.post_ref)
       ) grp
     ) g
     ${whereSql}
     order by
       case g.status when 'open' then 0 when 'recheck' then 1 when 'escalated' then 2 else 3 end,
       g.last_reported desc
     limit $1 offset $2`,
    params,
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { reports: page.map(toGroup), hasMore };
}

export async function getReportGroupByRef(client: Queryable, ref: string): Promise<AdminReportGroup | null> {
  const { reports } = await listReportGroupsForAdmin(client, { ref, limit: 1 });
  return reports[0] ?? null;
}

// Finds each case's content key through the web server's database role, so the web server can decrypt
// the text for the operator without the queue learning the group.
export async function getContentDekRefsByReportRef(client: Queryable, refs: string[]): Promise<Map<string, string>> {
  if (refs.length === 0) return new Map();
  const { rows } = await client.query<{ post_ref: string; content_dek_ref: string }>(
    `select distinct r.post_ref, i.content_dek_ref
     from reports r join initiatives i on i.id = r.initiative_id
     where r.post_ref = any($1::uuid[])`,
    [refs],
  );
  return new Map(rows.map((r) => [r.post_ref, r.content_dek_ref]));
}

// Report counts per author token or per group token, on the opaque tokens only.
export interface AdminReportCluster {
  kind: 'author' | 'initiative' | 'organizer';
  authorRef: string | null;
  initiativeRef: string;
  open: number;
  recheck: number;
  escalated: number;
  resolved: number;
  total: number;
}

interface ClusterRow {
  kind: 'author' | 'initiative' | 'organizer';
  author_ref: string | null;
  initiative_ref: string;
  open: number;
  recheck: number;
  escalated: number;
  resolved: number;
  total: number;
}

export async function listReportClusters(client: Queryable, by: 'author' | 'initiative'): Promise<AdminReportCluster[]> {
  const inner = `
    select post_ref,
           (array_agg(author_ref))[1] as author_ref,
           (array_agg(initiative_ref))[1] as initiative_ref,
           ${GROUP_STATUS_SQL} as status,
           max(created_at) as last_reported
    from reports
    group by post_ref`;
  const counts = `
    count(*) filter (where grp.status = 'open')::int as open,
    count(*) filter (where grp.status = 'recheck')::int as recheck,
    count(*) filter (where grp.status = 'escalated')::int as escalated,
    count(*) filter (where grp.status = 'resolved')::int as resolved,
    count(*)::int as total`;
  const orderBy = `order by count(*) filter (where grp.status in ('open','recheck','escalated')) desc, max(grp.last_reported) desc limit 500`;

  const sql =
    by === 'initiative'
      ? `select 'initiative' as kind, null::uuid as author_ref, grp.initiative_ref, ${counts}
         from (${inner}) grp group by grp.initiative_ref ${orderBy}`
      : `select case when grp.author_ref is not null then 'author' else 'organizer' end as kind,
                grp.author_ref, grp.initiative_ref, ${counts}
         from (${inner}) grp group by grp.author_ref, grp.initiative_ref ${orderBy}`;

  const { rows } = await client.query<ClusterRow>(sql);
  return rows.map((r) => ({
    kind: r.kind,
    authorRef: r.author_ref,
    initiativeRef: r.initiative_ref,
    open: Number(r.open),
    recheck: Number(r.recheck),
    escalated: Number(r.escalated),
    resolved: Number(r.resolved),
    total: Number(r.total),
  }));
}

// How many reported posts have an open report, for the console's badge.
export async function countOpenReports(client: Queryable): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `select count(*)::int as count from (
       select bool_or(status = 'open') as has_open from reports group by post_ref
     ) g where g.has_open`,
  );
  return Number(rows[0]?.count ?? 0);
}

// Finds a case's group and the member a mute would reach, on the web server's database role. The
// answer is used for the action and never sent to the operator. A departed author resolves to nobody.
export async function getReportTargetByRef(
  client: Queryable,
  ref: string,
): Promise<{
  initiativeId: string;
  muteTargetParticipantId: string | null;
} | null> {
  const { rows } = await client.query<{
    initiative_id: string;
    mute_target_participant_id: string | null;
  }>(
    `select r.initiative_id,
            coalesce(r.author_participant_id, o.id) as mute_target_participant_id
       from reports r
       left join participants o
         on o.initiative_id = r.initiative_id and o.is_organizer
            and r.author_ref is null and not r.author_identified
      where r.post_ref = $1
      limit 1`,
    [ref],
  );
  const r = rows[0];
  if (r) {
    return {
      initiativeId: r.initiative_id,
      muteTargetParticipantId: r.mute_target_participant_id,
    };
  }
  const { rows: caseRows } = await client.query<{ initiative_id: string }>(
    'select initiative_id from withheld_cases where post_ref = $1',
    [ref],
  );
  const c = caseRows[0];
  return c ? { initiativeId: c.initiative_id, muteTargetParticipantId: null } : null;
}

// What is in effect on a case, as yes-or-no answers and one date: group frozen, post removed or
// withheld, author mutable, muted or holding organizing authority now, and when a counter-notification
// was recorded. Never who or which group.
export interface ReportEnforcementState {
  frozen: boolean;
  postRemoved: boolean;
  authorMutable: boolean;
  authorMuted: boolean;
  authorIsLead: boolean;
  postWithheld: boolean;
  counterNoticeFiled: boolean;
  counterNoticeAt: Date | null;
}

const AUTHOR_ENFORCEMENT_JOIN = `
     join initiatives i on i.id = r.initiative_id
     left join posts wp on wp.id = r.post_id
     left join participants a on a.id = r.author_participant_id
     left join participants o
       on o.initiative_id = r.initiative_id and o.is_organizer
          and r.author_ref is null and not r.author_identified`;

const AUTHOR_ENFORCEMENT_COLS = `
       coalesce(a.operator_muted, o.operator_muted) as operator_muted,
       (a.id is not null or o.id is not null) as author_mutable,
       (coalesce(a.is_organizer, false)
         or coalesce(a.co_organizer_state, 'none') = 'accepted'
         or o.id is not null) as author_is_lead,
       (wp.withheld_at is not null) as post_withheld,
       (wp.withheld_counter_notice_at is not null) as counter_notice_filed,
       wp.withheld_counter_notice_at as counter_notice_at`;

interface EnforcementRow {
  post_id: string | null;
  operator_muted: boolean | null;
  author_mutable: boolean;
  author_is_lead: boolean;
  post_withheld: boolean;
  counter_notice_filed: boolean;
  counter_notice_at: Date | null;
}

const toEnforcementState = (row: EnforcementRow & { frozen: boolean }): ReportEnforcementState => ({
  frozen: row.frozen,
  postRemoved: row.post_id === null,
  authorMutable: row.author_mutable,
  authorMuted: row.operator_muted ?? false,
  authorIsLead: row.author_is_lead,
  postWithheld: row.post_withheld,
  counterNoticeFiled: row.counter_notice_filed,
  counterNoticeAt: row.counter_notice_at,
});

export async function getReportEnforcementState(
  client: Queryable,
  ref: string,
): Promise<ReportEnforcementState | null> {
  const { rows } = await client.query<EnforcementRow & { frozen: boolean }>(
    `select r.post_id, i.frozen, ${AUTHOR_ENFORCEMENT_COLS}
     from reports r ${AUTHOR_ENFORCEMENT_JOIN}
     where r.post_ref = $1
     limit 1`,
    [ref],
  );
  const row = rows[0];
  if (row) return toEnforcementState(row);
  const { rows: caseRows } = await client.query<{
    post_id: string | null;
    frozen: boolean;
    withheld: boolean;
    counter_notice: boolean;
    counter_notice_at: Date | null;
  }>(
    `select wc.post_id, i.frozen,
            (wc.restored_at is null) as withheld,
            (wc.counter_notice_at is not null) as counter_notice,
            wc.counter_notice_at
       from withheld_cases wc
       join initiatives i on i.id = wc.initiative_id
      where wc.post_ref = $1`,
    [ref],
  );
  const c = caseRows[0];
  if (!c) return null;
  return {
    frozen: c.frozen,
    postRemoved: c.post_id === null,
    authorMutable: false,
    authorMuted: false,
    authorIsLead: false,
    postWithheld: c.withheld && c.post_id !== null,
    counterNoticeFiled: c.counter_notice,
    counterNoticeAt: c.counter_notice_at,
  };
}

export async function getReportEnforcementStates(
  client: Queryable,
  refs: string[],
): Promise<Map<string, ReportEnforcementState>> {
  if (refs.length === 0) return new Map();
  const { rows } = await client.query<EnforcementRow & { ref: string; frozen: boolean }>(
    `select distinct on (r.post_ref) r.post_ref as ref, r.post_id, i.frozen, ${AUTHOR_ENFORCEMENT_COLS}
     from reports r ${AUTHOR_ENFORCEMENT_JOIN}
     where r.post_ref = any($1::uuid[])`,
    [refs],
  );
  const map = new Map<string, ReportEnforcementState>();
  for (const row of rows) {
    map.set(row.ref, toEnforcementState(row));
  }
  return map;
}

// Marks every report of a post resolved and writes the outcome into each report's encrypted details.
export async function resolveReportGroup(
  client: Queryable,
  ref: string,
  resolution: string,
  km: { wrapDek(dekRef: string, plaintext: string): Promise<Buffer>; unwrapDek(dekRef: string, wrapped: Buffer): Promise<string> },
): Promise<boolean> {
  const { rows } = await client.query<{ handle: string; meta_enc: Buffer | null; content_dek_ref: string }>(
    'select r.handle, r.meta_enc, i.content_dek_ref from reports r join initiatives i on i.id = r.initiative_id where r.post_ref = $1',
    [ref],
  );
  if (rows.length === 0) return false;
  for (const row of rows) {
    const meta = await decodeReportMeta((buf) => km.unwrapDek(row.content_dek_ref, buf), row.meta_enc);
    meta.resolution = resolution;
    const metaEnc = await km.wrapDek(row.content_dek_ref, JSON.stringify(meta));
    await client.query("update reports set status = 'resolved', resolved_at = now(), meta_enc = $2 where handle = $1", [
      row.handle,
      metaEnc,
    ]);
  }
  return true;
}

// Moves every report of a post under review, when the operator freezes its group.
export async function escalateReportGroup(client: Queryable, ref: string): Promise<boolean> {
  const { rowCount } = await client.query("update reports set status = 'escalated' where post_ref = $1", [ref]);
  return (rowCount ?? 0) > 0;
}

// Operator actions on one case run one at a time, under a lock on the case's reference.
export async function withReportGroupLock<T>(pool: Pool, ref: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [`report_ref:${ref}`]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// What a resolve needs, read on the web server's database role: the post, the group, who a mute would
// reach, who wrote the post, whether the group is frozen, and whether any reporter gave copyright as
// the reason. None of it is returned to the operator.
export interface ReportGroupResolveState {
  exists: boolean;
  postId: string | null;
  initiativeId: string | null;
  muteTargetParticipantId: string | null;
  frozen: boolean;
  hasUnresolved: boolean;
  hasCopyrightReason: boolean;
  postWithheld: boolean;
  authorParticipantId: string | null;
  authorIsOrganizerSeat: boolean;
}

export async function readReportGroupResolveState(client: Queryable, ref: string): Promise<ReportGroupResolveState> {
  const { rows } = await client.query<{
    n: number;
    post_id: string | null;
    initiative_id: string | null;
    mute_target_participant_id: string | null;
    frozen: boolean | null;
    has_unresolved: boolean | null;
    has_copyright: boolean | null;
    post_withheld: boolean | null;
    author_participant_id: string | null;
    author_is_organizer_seat: boolean | null;
  }>(
    `select count(*)::int as n,
            (array_agg(r.post_id))[1] as post_id,
            (array_agg(r.initiative_id))[1] as initiative_id,
            (array_agg(coalesce(r.author_participant_id, o.id)))[1] as mute_target_participant_id,
            bool_or(i.frozen) as frozen,
            bool_or(r.status <> 'resolved') as has_unresolved,
            bool_or(r.reason = 'copyright') as has_copyright,
            bool_or(wp.withheld_at is not null) as post_withheld,
            (array_agg(coalesce(r.author_participant_id, o.id)))[1] as author_participant_id,
            bool_or(o.id is not null and r.author_participant_id is null) as author_is_organizer_seat
     from reports r
     join initiatives i on i.id = r.initiative_id
     left join posts wp on wp.id = r.post_id
     left join participants o
       on o.initiative_id = r.initiative_id and o.is_organizer
          and r.author_ref is null and not r.author_identified
     where r.post_ref = $1`,
    [ref],
  );
  const row = rows[0];
  if (!row || row.n === 0) {
    const { rows: caseRows } = await client.query<{
      post_id: string | null;
      initiative_id: string;
      withheld: boolean;
      counter_notice: boolean;
    }>(
      `select post_id, initiative_id,
              (restored_at is null) as withheld,
              (counter_notice_at is not null) as counter_notice
         from withheld_cases where post_ref = $1`,
      [ref],
    );
    const c = caseRows[0];
    if (c) {
      const held = await client.query<{ frozen: boolean }>('select frozen from initiatives where id = $1', [
        c.initiative_id,
      ]);
      return {
        exists: true,
        postId: c.post_id,
        initiativeId: c.initiative_id,
        muteTargetParticipantId: null,
        frozen: held.rows[0]?.frozen ?? false,
        hasUnresolved: false,
        hasCopyrightReason: true,
        postWithheld: c.withheld && c.post_id !== null,
        authorParticipantId: null,
        authorIsOrganizerSeat: false,
      };
    }
    return {
      exists: false,
      postId: null,
      initiativeId: null,
      muteTargetParticipantId: null,
      frozen: false,
      hasUnresolved: false,
      hasCopyrightReason: false,
      postWithheld: false,
      authorParticipantId: null,
      authorIsOrganizerSeat: false,
    };
  }
  return {
    exists: true,
    postId: row.post_id,
    initiativeId: row.initiative_id,
    muteTargetParticipantId: row.mute_target_participant_id,
    frozen: row.frozen ?? false,
    hasUnresolved: row.has_unresolved ?? false,
    hasCopyrightReason: row.has_copyright ?? false,
    postWithheld: row.post_withheld ?? false,
    authorParticipantId: row.author_participant_id,
    authorIsOrganizerSeat: row.author_is_organizer_seat ?? false,
  };
}

// The operator's private note on a case, encrypted with the group's content key. A reporter's own
// record shows only whether a note exists, never its text.
export async function setReportGroupAdminNote(
  client: Queryable,
  ref: string,
  note: string,
  km: { wrapDek(dekRef: string, plaintext: string): Promise<Buffer> },
): Promise<boolean> {
  const dek = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from reports r join initiatives i on i.id = r.initiative_id where r.post_ref = $1 limit 1',
    [ref],
  );
  const dekRef = dek.rows[0]?.content_dek_ref;
  if (!dekRef) return false;
  const enc = note ? await km.wrapDek(dekRef, note) : null;
  const { rowCount } = await client.query('update reports set admin_note_enc = $2 where post_ref = $1', [ref, enc]);
  return (rowCount ?? 0) > 0;
}

// A member's own report, for their Data tab, with whether the reported post is withheld, in which case
// its words are held back.
export interface OwnReport {
  reason: ReportReason;
  snapshotBodyEnc: Buffer | null;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  noteEnc: Buffer | null;
  hasAdminNote: boolean;
  metaEnc: Buffer | null;
  postWithheld: boolean;
}

// The posts a member has reported, found by the member and never by the organizer seat, so the feed
// can hide Report on them.
export async function filerLinks(client: Queryable, km: AnswerKeyManager, participantId: string | null): Promise<{ seat: AnswerSeat | null; links: string[] }> {
  if (!participantId) return { seat: null, links: [] };
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return { seat: null, links: [] };
  const { rows } = await client.query<{ post_ref: string }>(
    'select distinct post_ref from reports where initiative_id = $1 and reporter_link is not null',
    [seat.initiativeId],
  );
  return { seat, links: rows.map((r) => seatLink(seat, 'report', r.post_ref)) };
}

export async function reportedPostIdsForViewer(
  client: Queryable,
  km: AnswerKeyManager,
  reporterParticipantId: string | null,
): Promise<Set<string>> {
  if (!reporterParticipantId) return new Set();
  const { links } = await filerLinks(client, km, reporterParticipantId);
  const { rows } = await client.query<{ post_id: string }>(
    `select post_id from reports where (reporter_participant_id = $1 or reporter_link = any($2::text[])) and post_id is not null
      order by created_at desc limit 2000`,
    [reporterParticipantId, links],
  );
  return new Set(rows.map((r) => r.post_id));
}

// How many of a member's reports are still open or under review, for the limit on open reports.
export async function countActiveReportsForReporter(
  client: Queryable,
  km: AnswerKeyManager,
  reporterParticipantId: string | null,
): Promise<number> {
  if (!reporterParticipantId) return 0;
  const { links } = await filerLinks(client, km, reporterParticipantId);
  const { rows } = await client.query<{ count: string }>(
    "select count(*)::int as count from reports where (reporter_participant_id = $1 or reporter_link = any($2::text[])) and status in ('open', 'escalated')",
    [reporterParticipantId, links],
  );
  return Number(rows[0]?.count ?? 0);
}

// The reports a member filed, found by the member. A report that names no filer is shown to no one.
export async function listOwnReports(
  client: Queryable,
  key: { reporterParticipantId: string | null },
  km: AnswerKeyManager,
  page?: { limit: number; offset: number },
): Promise<OwnReport[]> {
  type Row = {
    reason: ReportReason;
    snapshot_body_enc: Buffer | null;
    status: ReportStatus;
    created_at: Date;
    resolved_at: Date | null;
    note_enc: Buffer | null;
    has_admin_note: boolean;
    meta_enc: Buffer | null;
    post_withheld: boolean;
  };
  if (!key.reporterParticipantId) return [];
  const { links } = await filerLinks(client, km, key.reporterParticipantId);
  const { rows } = await client.query<Row>(
      `select r.reason, r.snapshot_body_enc, r.status, r.created_at, r.resolved_at, r.note_enc, r.meta_enc,
              (r.admin_note_enc is not null) as has_admin_note,
              (( wc.post_ref is not null and wc.restored_at is null)
                 or p.withheld_at is not null) as post_withheld
       from reports r
       left join withheld_cases wc on wc.post_ref = r.post_ref
       left join posts p on p.id = r.post_id
       where (r.reporter_participant_id = $1 or r.reporter_link = any($2::text[])) order by r.created_at desc
       ${page ? 'limit $3 offset $4' : ''}`,
      page ? [key.reporterParticipantId, links, page.limit, page.offset] : [key.reporterParticipantId, links],
    );
  return rows.map((r) => ({
    reason: r.reason,
    snapshotBodyEnc: r.snapshot_body_enc,
    status: r.status,
    createdAt: r.created_at.toISOString(),
    resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
    noteEnc: r.note_enc,
    hasAdminNote: r.has_admin_note,
    metaEnc: r.meta_enc,
    postWithheld: r.post_withheld,
  }));
}
