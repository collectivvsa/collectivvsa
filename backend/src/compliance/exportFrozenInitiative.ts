// Builds the export of one group under a legal hold, in answer to legal process. It needs a hold for the
// same case and two approvals, and records its start and finish in the legal-request log. Text that was
// end-to-end encrypted is exported in the sealed form the server holds and cannot read.
import type { Pool } from 'pg';
import { hasActiveHoldForCase } from './legalHold.js';
import { createHash, randomUUID } from 'node:crypto';
import { createPayloadWriter, forEachPage, EXPORT_PAGE_SIZE } from './payloadWriter.js';
import { appendLawfulAccessLog, stableStringify } from './lawfulAccessLog.js';
import { consumeApprovals, countDistinctApprovals, InsufficientApprovalsError, REQUIRED_APPROVALS } from './authorizations.js';
import type { InitiativeDetailMeta } from '../initiatives/repository.js';
import { decodeReportMeta } from '../reports/repository.js';
import { epochStartMs } from '../vouch/epoch.js';
import { answerLink, answerLinkKey, VERIFIED_KINDS, type AnswerTable } from '../participants/answerLink.js';

export interface DekUnwrapper {
  unwrapDek(kmsDekId: string, wrapped: Buffer): Promise<string>;
  decryptBytes(kmsDekId: string, wrapped: Buffer): Promise<Buffer>;
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

// Records, as its own log entry, that an export's file reached its final path.
export async function finalizeExport(
  db: Pool,
  entry: { initiativeId: string; caseRef: string; runBy: string; generatedAt: string; manifest: LawfulExportManifest },
): Promise<void> {
  const client = await db.connect();
  try {
    await client.query('begin');
    await appendLawfulAccessLog(client, {
      initiativeId: entry.initiativeId,
      caseRef: entry.caseRef,
      runBy: entry.runBy,
      generatedAt: entry.generatedAt,
      action: 'export',
      recordCounts: entry.manifest.counts,
      payloadSha256: entry.manifest.archiveSha256,
      attemptId: entry.manifest.attemptId,
    });
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export class InitiativeNotFoundError extends Error {
  constructor(id: string) {
    super(`No initiative ${id}`);
    this.name = 'InitiativeNotFoundError';
  }
}

export class InitiativeNotHeldForCaseError extends Error {
  constructor(readonly initiativeId: string, readonly caseRef: string, readonly heldBy: string[]) {
    super(
      `Initiative ${initiativeId} is under a legal hold, but NOT for case ${caseRef}`
        + (heldBy.length > 0 ? ` (held by: ${heldBy.join(', ')})` : '')
        + '. Place a hold for THIS case first: freeze-initiative --code='
        + `${initiativeId} --case=${caseRef} --by=<name> --confirm`,
    );
    this.name = 'InitiativeNotHeldForCaseError';
  }
}

export class InitiativeNotFrozenError extends Error {
  constructor(id: string) {
    super(`Initiative ${id} is not under a legal hold -- place one first (npm run freeze-initiative) before a lawful-access export`);
    this.name = 'InitiativeNotFrozenError';
  }
}

export class LawfulExportDecryptError extends Error {
  constructor(label: string, cause: unknown) {
    super(
      `lawful export aborted: could not decrypt ${label} (${cause instanceof Error ? cause.message : String(cause)}). ` +
        'The export is fail-closed -- no completed export is recorded; only the export-pending attempt remains. ' +
        'Retry once DEK/Secret-Manager access is healthy; if the ciphertext is genuinely unrecoverable, handle it via an explicit, separately-approved partial export.',
      { cause },
    );
    this.name = 'LawfulExportDecryptError';
  }
}

export class LawfulExportParseError extends Error {
  constructor(label: string, cause: unknown) {
    super(
      `lawful export aborted: decrypted ${label} did not parse to the expected JSON shape ` +
        `(${cause instanceof Error ? cause.message : String(cause)}). The export is fail-closed -- no completed ` +
        'export is recorded; only the export-pending attempt remains. Investigate the corruption; if the blob ' +
        'is genuinely unrecoverable, handle it via an explicit, separately-approved partial export.',
      { cause },
    );
    this.name = 'LawfulExportParseError';
  }
}

function parseExportObject<T>(label: string, raw: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new LawfulExportParseError(label, err);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new LawfulExportParseError(label, new Error('decrypted metadata is not a JSON object'));
  }
  return parsed as T;
}

function parseExportArray<T>(label: string, raw: string): T[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new LawfulExportParseError(label, err);
  }
  if (!Array.isArray(parsed)) {
    throw new LawfulExportParseError(label, new Error('decrypted value is not a JSON array'));
  }
  return parsed as T[];
}

export interface LawfulExportManifest {
  schemaVersion: number;
  tool: string;
  initiativeId: string;
  caseRef: string;
  runBy: string;
  generatedAt: string;
  legalHold: true;
  approvedBy: string[];
  counts: Record<string, number>;
  warnings: string[];
  payloadSha256: string;
  archiveSha256: string;
  attemptId: string;
}

export interface LawfulExportAttachment {
  file: string;
  bytes: Buffer;
}

export interface LawfulExport {
  manifest: LawfulExportManifest;
  payloadText: string | null;
  attachments: LawfulExportAttachment[];
}

const EXPORT_SCHEMA_VERSION = 1;

interface ParticipantSignupMeta {
  identityMethod?: string;
  ageAttestedAt?: string | null;
  usAttestedAt?: string | null;
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  termsSha256?: string | null;
  termsLanguage?: string | null;
}

// First step, before anything is decrypted: checks that the group exists and is held for this case, uses
// the two approvals and records the attempt in the log, in one committed transaction.
async function recordExportAttempt(
  db: Pool,
  opts: { initiativeId: string; caseRef: string; runBy: string; generatedAt: string },
): Promise<{ approvedBy: string[]; attemptId: string }> {
  const attemptId = randomUUID();
  const client = await db.connect();
  try {
    await client.query('begin');
    const pre = await client.query<{ legal_hold: boolean }>('select legal_hold from initiatives where id = $1 for update', [
      opts.initiativeId,
    ]);
    if (!pre.rows[0]) throw new InitiativeNotFoundError(opts.initiativeId);
    if (pre.rows[0].legal_hold !== true) throw new InitiativeNotFrozenError(opts.initiativeId);
    if (!(await hasActiveHoldForCase(client, opts.initiativeId, opts.caseRef))) {
      const held = await client.query<{ case_ref: string }>(
        'select case_ref from legal_holds where initiative_id = $1 order by case_ref',
        [opts.initiativeId],
      );
      throw new InitiativeNotHeldForCaseError(opts.initiativeId, opts.caseRef, held.rows.map((r) => r.case_ref));
    }
    const have = await countDistinctApprovals(client, { action: 'export', target: opts.initiativeId, caseRef: opts.caseRef });
    if (have < REQUIRED_APPROVALS) {
      throw new InsufficientApprovalsError('export', opts.initiativeId, have, REQUIRED_APPROVALS);
    }
    const approvedBy = await consumeApprovals(client, { action: 'export', target: opts.initiativeId, caseRef: opts.caseRef });
    await appendLawfulAccessLog(client, {
      initiativeId: opts.initiativeId,
      caseRef: opts.caseRef,
      runBy: opts.runBy,
      generatedAt: opts.generatedAt,
      action: 'export-pending',
      recordCounts: null,
      payloadSha256: null,
      attemptId,
    });
    await client.query('commit');
    return { approvedBy, attemptId };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// Second step: reads the whole group in one consistent snapshot with its row locked, decrypts it and
// writes it out a page at a time. A value that fails to decrypt or to parse stops the export, so nothing
// is left out silently.
export async function exportFrozenInitiative(
  db: Pool,
  unwrapper: DekUnwrapper,
  opts: {
    initiativeId: string;
    caseRef: string;
    runBy: string;
    generatedAt: string;
    outFileName: string;
    pageSize?: number;
  },
  publish?: (bundle: LawfulExport) => void | Promise<void>,
  attachmentSink?: (attachment: LawfulExportAttachment) => void | Promise<void>,
  payloadSink?: (chunk: string) => void,
): Promise<LawfulExport> {
  const { initiativeId } = opts;
  const warnings: string[] = [];
  const companionDir = `${opts.outFileName}.attachments`;

  const { approvedBy, attemptId } = await recordExportAttempt(db, opts);

  const client = await db.connect();
  try {
    await client.query('begin isolation level repeatable read');
    const initRes = await client.query<Record<string, unknown> & { legal_hold: boolean; contact_dek_ref: string; content_dek_ref: string }>(
      'select * from initiatives where id = $1 for update',
      [initiativeId],
    );
    const initiative = initRes.rows[0];
    if (!initiative) throw new InitiativeNotFoundError(initiativeId);
    if (initiative.legal_hold !== true) throw new InitiativeNotFrozenError(initiativeId);
  const contactDekRef = initiative.contact_dek_ref;
  const contentDekRef = initiative.content_dek_ref;

  const decryptUnder =
    (dekRef: string) =>
    async (label: string, buf: Buffer | null): Promise<string | null> => {
      if (!buf) return null;
      try {
        return await unwrapper.unwrapDek(dekRef, buf);
      } catch (err) {
        throw new LawfulExportDecryptError(label, err);
      }
    };
  const decrypt = decryptUnder(contactDekRef);
  const decryptContentField = decryptUnder(contentDekRef);

  // Each answer row names its member by a fingerprint, so the export works out whose it is from the
  // roster and exports the member id.
  const answerKey = await answerLinkKey(unwrapper, contentDekRef);
  const rosterIds = (await client.query<{ id: string }>(
    'select id from participants where initiative_id = $1 order by id',
    [initiativeId],
  )).rows.map((r) => r.id);
  const ownersFor = (table: AnswerTable, scope: string): Map<string, string> =>
    new Map(rosterIds.map((id) => [answerLink(answerKey, table, scope, id), id]));
  const fixedOwners = new Map<string, Map<string, string>>([
    ['strike', ownersFor('strike', '')],
    ['meeting', ownersFor('meeting', '')],
    ['pledge', ownersFor('pledge', '')],
    ['test', ownersFor('test', '')],
    ['checkin', ownersFor('checkin', '')],
    ['team', ownersFor('team', '')],
    ...VERIFIED_KINDS.map((kind) => [`verified:${kind}`, ownersFor('verified', kind)] as [string, Map<string, string>]),
  ]);
  let pollOwners: { pollId: string; owners: Map<string, string> } | null = null;
  let unmatchedAnswers = 0;
  const answerOwner = (row: { member_link: string }, owners: Map<string, string> | undefined): string | null => {
    const owner = owners?.get(row.member_link);
    if (owner) return owner;
    unmatchedAnswers += 1;
    return null;
  };
  const pollOwner = (row: { poll_id: string; member_link: string }): string | null => {
    if (pollOwners?.pollId !== row.poll_id) pollOwners = { pollId: row.poll_id, owners: ownersFor('poll', row.poll_id) };
    return answerOwner(row, pollOwners.owners);
  };
  const checkinsByMember = new Map<string, Date>();
  for (const r of (
    await client.query<{ member_link: string; checked_in_at: Date }>('select member_link, checked_in_at from strike_checkins where initiative_id = $1', [initiativeId])
  ).rows) {
    const owner = answerOwner(r, fixedOwners.get('checkin'));
    if (owner) checkinsByMember.set(owner, r.checked_in_at);
  }
  const scopedOwners = new Map<AnswerTable, { scope: string; owners: Map<string, string> }>();
  const scopedOwner = (table: AnswerTable, scope: string, row: { participant_id: string | null; member_link: string | null }): string | null => {
    if (row.participant_id) return row.participant_id;
    let cached = scopedOwners.get(table);
    if (cached?.scope !== scope) {
      cached = { scope, owners: ownersFor(table, scope) };
      scopedOwners.set(table, cached);
    }
    return answerOwner({ member_link: row.member_link ?? '' }, cached.owners);
  };

  // The group's own record with its encrypted fields decrypted: title, description, employer domain,
  // event details and settings, and the organizer's display name, avatar and mark. The freeze reference
  // shown to members is left out.
  initiative.strike_details = await decryptContentField('strike details', (initiative.strike_details_enc as Buffer | null) ?? null);
  initiative.meeting_details = await decryptContentField('meeting details', (initiative.meeting_details_enc as Buffer | null) ?? null);
  delete initiative.strike_details_enc;
  delete initiative.meeting_details_enc;
  delete initiative.frozen_ref;

  initiative.title = await decryptContentField('title', (initiative.title_enc as Buffer | null) ?? null);
  initiative.description = await decryptContentField('description', (initiative.description_enc as Buffer | null) ?? null);
  const descriptionSealed = initiative.description_sealed === true;
  delete initiative.description_sealed;
  const historySealedAt = (initiative.history_sealed_at as Date | null | undefined) ?? null;
  delete initiative.history_sealed_at;
  initiative.domain = await decryptContentField('domain', (initiative.domain_enc as Buffer | null) ?? null);
  delete initiative.domain_enc;
  let detail: InitiativeDetailMeta = {};
  const detailRaw = await decryptContentField('detail metadata', (initiative.detail_meta_enc as Buffer | null) ?? null);
  if (detailRaw !== null) {
    detail = parseExportObject<InitiativeDetailMeta>('detail metadata', detailRaw);
  }
  initiative.strike_end = detail.strikeEnd ?? null;
  initiative.meeting_end = detail.meetingEnd ?? null;
  initiative.checkin_started_at = detail.checkinStartedAt ?? null;
  initiative.estimated_unit_size = detail.estimatedUnitSize ?? null;
  initiative.entra_tenant_id = detail.entraTenantId ?? null;
  const orgRes = await client.query<{ avatar_enc: Buffer | null; username_enc: Buffer | null; emblem_enc: Buffer | null }>(
    'select avatar_enc, username_enc, emblem_enc from participants where initiative_id = $1 and is_organizer limit 1',
    [initiativeId],
  );
  const orgRow = orgRes.rows[0];
  initiative.organizer_avatar = orgRow ? await decryptContentField('organizer avatar', orgRow.avatar_enc) : null;
  initiative.organizer_username = orgRow ? await decryptContentField('organizer display name', orgRow.username_enc) : null;
  initiative.organizer_emblem = orgRow ? await decryptContentField('organizer emblem', orgRow.emblem_enc) : null;
  initiative.checkin_code = detail.checkinCode ?? null;
  initiative.verification_method = detail.verificationMethod ?? null;
  initiative.industry = detail.industry ?? null;
  initiative.has_existing_union = detail.hasExistingUnion ?? false;
  initiative.union_drive_started_at = detail.unionDriveStartedAt ?? null;
  initiative.areas = Array.isArray(detail.areas) ? detail.areas : [];
  const testRaw = await decryptContentField('majority test', (initiative.majority_test_enc as Buffer | null) ?? null);
  initiative.majority_test = testRaw !== null ? parseExportObject<Record<string, unknown>>('majority test', testRaw) : null;
  initiative.coverage_building = detail.coverageBuilding ?? null;
  initiative.strike_details_sealed = initiative.strike_details !== null && detail.strikeDetailsSealed === true;
  initiative.meeting_details_sealed = initiative.meeting_details !== null && detail.meetingDetailsSealed === true;
  initiative.description_sealed = initiative.description !== null && descriptionSealed;
  initiative.history_sealed_at = historySealedAt;
  delete initiative.majority_test_enc;
  delete initiative.title_enc;
  delete initiative.description_enc;
  delete initiative.detail_meta_enc;

  // Each member's row: handle, username, organizer and co-organizer history, how they verified, what they
  // attested and accepted, identity fingerprint, decrypted notification contacts, avatar, mark, join and
  // check-in times, posting and confirmation status, and organizing level.
  type ExportParticipantRow = {
    id: string;
    handle: string;
    is_organizer: boolean;
    former_organizer_at: Date | null;
    username_enc: Buffer | null;
    signup_meta_enc: Buffer | null;
    identity_digest: string | null;
    notify_email: boolean;
    notify_email_enc: Buffer | null;
    notify_phone: boolean;
    notify_phone_enc: Buffer | null;
    joined_at: Date;
    checked_in_at: Date | null;
    can_post: boolean;
    operator_muted: boolean;
    avatar_enc: Buffer | null;
    emblem_enc: Buffer | null;
    co_organizer_state: string;
    co_organizer_decided_at: Date | null;
    co_organizer_outcome_ack: boolean;
    co_organizer_revoked_unseen: boolean;
    confirmed: boolean;
    organizing_meta_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_self: Buffer | null;
    username_hash_digest: string | null;
    ks: string;
  };
  const participantPage = (last: ExportParticipantRow | null, size: number) =>
    client.query<ExportParticipantRow>(
      `select id, handle, is_organizer, username_enc, signup_meta_enc, identity_digest,
            notify_email, notify_email_enc, notify_phone, notify_phone_enc,
            joined_at, checked_in_at, can_post, operator_muted, avatar_enc, emblem_enc,
            co_organizer_state, co_organizer_decided_at, co_organizer_outcome_ack, co_organizer_revoked_unseen,
            former_organizer_at, confirmed, organizing_meta_enc, username_sealed, username_self,
            username_hash_digest, joined_at::text as ks
     from participants
     where initiative_id = $1 ${last ? 'and (joined_at, id) > ($3::timestamptz, $4)' : ''}
     order by joined_at, id
     limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  // Left out of each member's row: password hashes, read positions, notification language and digest
  // choice, earlier terms acceptances, the app's own hash of the username, and copies of the Verified
  // chat's key.
  const mapParticipant = async (p: ExportParticipantRow) => {
    const signupMetaRaw = await decryptContentField(`participant ${p.id} signup_meta`, p.signup_meta_enc);
    let signupMeta: ParticipantSignupMeta = {};
    if (signupMetaRaw) {
      signupMeta = parseExportObject<ParticipantSignupMeta>(`participant ${p.id} signup_meta`, signupMetaRaw);
    }
    return {
      id: p.id,
      handle: p.handle,
      is_organizer: p.is_organizer,
      former_organizer_at: p.former_organizer_at,
      username: await decryptContentField(`participant ${p.id} username`, p.username_enc),
      identity_method: signupMeta.identityMethod ?? null,
      age_attested_at: signupMeta.ageAttestedAt ?? null,
      us_attested_at: signupMeta.usAttestedAt ?? null,
      terms_version: signupMeta.termsVersion ?? null,
      terms_accepted_at: signupMeta.termsAcceptedAt ?? null,
      identity_digest: p.identity_digest,
      notify_email: p.notify_email,
      notify_email_value: await decrypt(`participant ${p.id} notify_email`, p.notify_email_enc),
      notify_phone: p.notify_phone,
      notify_phone_value: await decrypt(`participant ${p.id} notify_phone`, p.notify_phone_enc),
      joined_at: p.joined_at,
      checked_in_at: p.checked_in_at ?? checkinsByMember.get(p.id) ?? null,
      can_post: p.can_post,
      operator_muted: p.operator_muted,
      avatar: await decryptContentField(`participant ${p.id} avatar`, p.avatar_enc),
      emblem: await decryptContentField(`participant ${p.id} emblem`, p.emblem_enc),
      co_organizer_state: p.co_organizer_state,
      co_organizer_decided_at: p.co_organizer_decided_at,
      co_organizer_outcome_ack: p.co_organizer_outcome_ack,
      co_organizer_revoked_unseen: p.co_organizer_revoked_unseen,
      terms_sha256: signupMeta.termsSha256 ?? null,
      terms_language: signupMeta.termsLanguage ?? null,
      confirmed: p.confirmed,
      organizing: await (async () => {
        const raw = await decryptContentField(`participant ${p.id} organizing_meta`, p.organizing_meta_enc);
        if (raw === null) return null;
        const organizing = parseExportObject<Record<string, unknown>>(`participant ${p.id} organizing_meta`, raw);
        delete organizing.verifiedKey;
        return organizing;
      })(),
      username_sealed: await decryptContentField(`participant ${p.id} username_sealed`, p.username_sealed),
      username_self: await decryptContentField(`participant ${p.id} username_self`, p.username_self),
      username_hash_digest: p.username_enc === null ? p.username_hash_digest : null,
    };
  };

  // Every post in every channel, withheld ones included, decrypted, with its audience, author, editor,
  // poll details and event markers. End-to-end encrypted text is exported as stored and marked as such.
  type ExportPostRow = Record<string, unknown> & {
    id: string;
    ks: string;
    content_enc: Buffer | null;
    question_enc: Buffer | null;
    options_enc: Buffer | null;
    meta_enc: Buffer | null;
    edited_at_enc: Buffer | null;
  };
  const postPage = (last: ExportPostRow | null, size: number) =>
    client.query<ExportPostRow>(
      `select id, audience, type, content_enc, question_enc, options_enc, meta_enc, created_at, author_type,
              author_participant_id, actor_participant_id, actor_recorded, reply_to_post_id,
              edited_at_enc, edited_by_participant_id,
              withheld_at, withheld_counter_notice_at, created_at::text as ks
       from posts
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id
       limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapPost = async ({ content_enc, question_enc, options_enc, meta_enc, edited_at_enc, ks: _ks, ...rest }: ExportPostRow) => {
      const optionsJson = await decryptContentField(`post ${rest.id} options`, options_enc);
      const metaJson = await decryptContentField(`post ${rest.id} meta`, meta_enc);
      let meta: { strikeEvent?: string | null; meetingEvent?: string | null; testEvent?: string | null; roomMeeting?: { at: string; mode: string; where: string } | null; notify?: boolean; automated?: boolean; organizerAgreed?: boolean; closesAt?: string | null; authorLead?: boolean; pollAnswers?: string | null; maxChoices?: number | null; textSealed?: boolean; frankingTag?: string; authorKey?: string; documentRef?: { titleSealed?: boolean } | null; historySealed?: boolean; optionTags?: string[] } = {};
      if (metaJson) {
        meta = parseExportObject(`post ${rest.id} meta`, metaJson);
      }
      return {
        ...rest,
        content: await decryptContentField(`post ${rest.id} content`, content_enc),
        question: await decryptContentField(`post ${rest.id} question`, question_enc),
        options: optionsJson === null ? null : parseExportArray<string>(`post ${rest.id} options`, optionsJson),
        closes_at: meta.closesAt ?? null,
        organizer_agreed: meta.organizerAgreed ?? false,
        strike_event: meta.strikeEvent ?? null,
        meeting_event: meta.meetingEvent ?? null,
        notify: meta.notify ?? false,
        automated: meta.automated ?? false,
        author_lead: meta.authorLead ?? null,
        edited_at: await decryptContentField(`post ${rest.id} edited at`, edited_at_enc),
        test_event: meta.testEvent ?? null,
        room_meeting: meta.roomMeeting ?? null,
        poll_answers: meta.pollAnswers ?? null,
        max_choices: meta.maxChoices ?? null,
        text_sealed: meta.textSealed === true,
        franking_tag: typeof meta.frankingTag === 'string' ? meta.frankingTag : null,
        author_key: typeof meta.authorKey === 'string' ? meta.authorKey : null,
        document_title_sealed: meta.documentRef?.titleSealed === true,
        history_sealed: meta.textSealed === true && meta.historySealed === true,
        option_tags: meta.textSealed === true && meta.historySealed === true && Array.isArray(meta.optionTags) ? meta.optionTags : null,
      };
  };

  // Each member's response to each poll.
  type ExportPollRow = {
    poll_id: string;
    option_index: number | null;
    responded_at: Date;
    choices: number[] | null;
    ratings: number[] | null;
    member_link: string;
  };
  const pollResponsePage = (last: ExportPollRow | null, size: number) =>
    client.query<ExportPollRow>(
      `select pr.poll_id, pr.option_index, pr.responded_at, pr.choices, pr.ratings, pr.member_link
       from poll_responses pr
       where exists (select 1 from posts p where p.id = pr.poll_id and p.initiative_id = $1)
         ${last ? 'and (pr.poll_id, pr.member_link) > ($3, $4)' : ''}
       order by pr.poll_id, pr.member_link
       limit $2`,
      last ? [initiativeId, size, last.poll_id, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);

  // Reports: who reported which post and why, the reporter's note, the preserved copy of the reported
  // post, and the operator's note and resolution.
  type ExportReportRow = Record<string, unknown> & {
    handle: string;
    ks: string;
    snapshot_body_enc: Buffer | null;
    note_enc: Buffer | null;
    admin_note_enc: Buffer | null;
    meta_enc: Buffer | null;
  };
  // Copyright takedown cases: when a post was withheld, whether its author contested it, and whether it
  // was restored. No content.
  type ExportWithheldCaseRow = {
    post_ref: string;
    post_id: string | null;
    withheld_at: Date;
    counter_notice_at: Date | null;
    restored_at: Date | null;
    ks: string;
  };
  const withheldCasePage = (last: ExportWithheldCaseRow | null, size: number) =>
    client.query<ExportWithheldCaseRow>(
      `select post_ref, post_id, withheld_at, counter_notice_at, restored_at
              , withheld_at::text as ks
       from withheld_cases
       where initiative_id = $1 ${last ? 'and (withheld_at, post_ref) > ($3::timestamptz, $4)' : ''}
       order by withheld_at, post_ref
       limit $2`,
      last ? [initiativeId, size, last.ks, last.post_ref] : [initiativeId, size],
    ).then((r) => r.rows);

  const reportPage = (last: ExportReportRow | null, size: number) =>
    client.query<ExportReportRow>(
      `select handle, reporter_participant_id, reporter_role, post_id, author_participant_id,
              reason, note_enc, meta_enc, snapshot_body_enc, status, created_at, resolved_at, admin_note_enc
              , created_at::text as ks, reporter_link, post_ref as group_ref
       from reports
       where initiative_id = $1 ${last ? 'and (created_at, handle) > ($3::timestamptz, $4)' : ''}
       order by created_at, handle
       limit $2`,
      last ? [initiativeId, size, last.ks, last.handle] : [initiativeId, size],
    ).then((r) => r.rows);
  const reportOwners = new Map<string, Map<string, string>>();
  const filerOf = (row: { reporter_participant_id: unknown; reporter_link: unknown; group_ref: unknown }): string | null => {
    if (typeof row.reporter_participant_id === 'string') return row.reporter_participant_id;
    if (typeof row.reporter_link !== 'string' || typeof row.group_ref !== 'string') return null;
    let owners = reportOwners.get(row.group_ref);
    if (!owners) {
      owners = ownersFor('report', row.group_ref);
      reportOwners.set(row.group_ref, owners);
    }
    return answerOwner({ member_link: row.reporter_link }, owners);
  };
  const mapReport = async ({ snapshot_body_enc, note_enc, admin_note_enc, meta_enc, ks: _ks, reporter_link, group_ref, ...rest }: ExportReportRow) => {
      const meta = await decodeReportMeta(
        (buf) => decryptContentField('report meta', buf).then((s) => s ?? ''),
        meta_enc,
      );
      return {
        ...rest,
        reporter_participant_id: filerOf({ reporter_participant_id: rest.reporter_participant_id, reporter_link, group_ref }),
        snapshot_kind: meta.snapshotKind,
        resolution: meta.resolution,
        author_was_lead: meta.authorWasLead,
        note: await decryptContentField(`report ${rest.handle} note`, note_enc),
        snapshot_body: await decryptContentField(`report ${rest.handle} snapshot`, snapshot_body_enc),
        admin_note: await decryptContentField(`report ${rest.handle} admin_note`, admin_note_enc),
        snapshot_from_reporter: meta.snapshotFromReporter === true,
        snapshot_verified: meta.snapshotFromReporter === true && typeof meta.snapshotVerified === 'boolean' ? meta.snapshotVerified : null,
      };
  };

  // Each member's commitments to a strike or a meeting, and pledges, with their times.
  type ExportMeetingRow = { member_link: string; committed_at_enc: Buffer | null };
  const meetingPage = (last: ExportMeetingRow | null, size: number) =>
    client.query<ExportMeetingRow>(
      `select member_link, committed_at_enc from meeting_commitments
       where initiative_id = $1 ${last ? 'and member_link > $3' : ''}
       order by member_link limit $2`,
      last ? [initiativeId, size, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);
  type ExportPledgeRow = { member_link: string; pledged_at_enc: Buffer | null };
  const pledgePage = (last: ExportPledgeRow | null, size: number) =>
    client.query<ExportPledgeRow>(
      `select member_link, pledged_at_enc from authorization_pledges
       where initiative_id = $1 ${last ? 'and member_link > $3' : ''}
       order by member_link limit $2`,
      last ? [initiativeId, size, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);
  type ExportStrikeRow = { member_link: string; committed_at: Date; ks: string };
  const strikePage = (last: ExportStrikeRow | null, size: number) =>
    client.query<ExportStrikeRow>(
      `select member_link, committed_at, committed_at::text as ks
       from strike_commitments
       where initiative_id = $1 ${last ? 'and (committed_at, member_link) > ($3::timestamptz, $4)' : ''}
       order by committed_at, member_link limit $2`,
      last ? [initiativeId, size, last.ks, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapStrike = (r: ExportStrikeRow) => ({ participant_id: answerOwner(r, fixedOwners.get('strike')), committed_at: r.committed_at });

  // The organizer's notification contacts and every device's push subscription, decrypted. The language a
  // device is notified in is left out.
  const organizerContactRows = (await client.query<{
    notify_email: boolean;
    notify_email_enc: Buffer | null;
    notify_phone: boolean;
    notify_phone_enc: Buffer | null;
  }>(
    'select notify_email, notify_email_enc, notify_phone, notify_phone_enc from organizer_contacts where initiative_id = $1',
    [initiativeId],
  )).rows;
  const mapOrganizerContact = async (oc: {
    notify_email: boolean;
    notify_email_enc: Buffer | null;
    notify_phone: boolean;
    notify_phone_enc: Buffer | null;
  }) => ({
    notify_email: oc.notify_email,
    notify_email_value: await decrypt('organizer notify_email', oc.notify_email_enc),
    notify_phone: oc.notify_phone,
    notify_phone_value: await decrypt('organizer notify_phone', oc.notify_phone_enc),
  });

  type ExportPushRow = {
    id: string;
    participant_id: string | null;
    owner_role: string;
    endpoint_hash: string;
    subscription_enc: Buffer | null;
    created_at: Date;
    ks: string;
  };
  const pushPage = (last: ExportPushRow | null, size: number) =>
    client.query<ExportPushRow>(
      `select id, participant_id, owner_role, endpoint_hash, subscription_enc, created_at,
              created_at::text as ks
       from push_subscriptions
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapPush = async (ps: ExportPushRow) => ({
      id: ps.id,
      participant_id: ps.participant_id,
      owner_role: ps.owner_role,
      endpoint_hash: ps.endpoint_hash,
      created_at: ps.created_at,
      subscription: await decrypt(`push ${ps.id} subscription`, ps.subscription_enc),
  });

  // Documents and members' suggested edits, decrypted, with who could read each. End-to-end encrypted
  // ones are exported in their sealed form.
  type ExportDocumentRow = {
    id: string; title_enc: Buffer | null; body_enc: Buffer | null; version: number; created_at: Date; updated_at: Date; audience: string; ks: string;
    text_sealed: boolean;
  };
  const documentPage = (last: ExportDocumentRow | null, size: number) =>
    client.query<ExportDocumentRow>(
      `select id, title_enc, body_enc, version, created_at, updated_at, audience, text_sealed, created_at::text as ks from documents
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapDocument = async (d: ExportDocumentRow) => ({
      id: d.id,
      version: d.version,
      created_at: d.created_at,
      updated_at: d.updated_at,
      title: await decryptContentField(`document ${d.id} title`, d.title_enc),
      body: await decryptContentField(`document ${d.id} body`, d.body_enc),
      audience: d.audience,
      text_sealed: d.text_sealed,
  });
  type ExportSuggestionRow = {
    id: string; document_id: string; suggester_participant_id: string | null;
    proposed_body_enc: Buffer | null; note_enc: Buffer | null; base_body_enc: Buffer | null;
    base_version: number; status: string; created_at: Date; resolved_at: Date | null; ks: string;
    text_sealed: boolean; author_key_enc: Buffer | null; franking_tags_enc: Buffer | null;
  };
  const suggestionPage = (last: ExportSuggestionRow | null, size: number) =>
    client.query<ExportSuggestionRow>(
      `select id, document_id, suggester_participant_id, proposed_body_enc, note_enc, base_body_enc,
              base_version, status, created_at, resolved_at, text_sealed, author_key_enc, franking_tags_enc, created_at::text as ks
       from document_suggestions
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapSuggestion = async (s: ExportSuggestionRow) => ({
      id: s.id,
      document_id: s.document_id,
      suggester_participant_id: s.suggester_participant_id,
      base_version: s.base_version,
      status: s.status,
      created_at: s.created_at,
      resolved_at: s.resolved_at,
      proposed_body: await decryptContentField(`suggestion ${s.id} proposed_body`, s.proposed_body_enc),
      note: await decryptContentField(`suggestion ${s.id} note`, s.note_enc),
      base_body: await decryptContentField(`suggestion ${s.id} base_body`, s.base_body_enc),
      text_sealed: s.text_sealed,
      author_key: await decryptContentField(`suggestion ${s.id} author_key`, s.author_key_enc),
      franking_tags: await (async () => {
        const raw = await decryptContentField(`suggestion ${s.id} franking_tags`, s.franking_tags_enc);
        return raw === null ? null : JSON.parse(raw);
      })(),
  });

  // Contact-us conversations between the group's members and the operators, every message decrypted, and
  // the operators' private case notes, labeled as operator work product.
  type ExportConversationRow = {
    handle: string; owner_role: string; author_participant_id: string | null; created_at_enc: Buffer | null;
    author_link: string | null; kind: string; report_handle: string | null; takedown_post_ref: string | null;
  };
  const conversationPage = (last: ExportConversationRow | null, size: number) =>
    client.query<ExportConversationRow>(
      `select handle, owner_role, author_participant_id, created_at_enc, author_link, kind, report_handle, takedown_post_ref
       from support_conversations
       where initiative_id = $1 ${last ? 'and handle > $3' : ''}
       order by handle limit $2`,
      last ? [initiativeId, size, last.handle] : [initiativeId, size],
    ).then((r) => r.rows);
  const conversationOwner = (c: ExportConversationRow): string | null => {
    if (c.author_participant_id || !c.author_link) return c.author_participant_id;
    const scope = c.kind === 'report' ? `report:${c.report_handle}` : c.kind === 'takedown' ? `takedown:${c.takedown_post_ref}` : 'member';
    return answerOwner({ member_link: c.author_link }, ownersFor('support', scope));
  };
  const mapConversation = async (c: ExportConversationRow) => ({
      handle: c.handle,
      owner_role: c.owner_role,
      author_participant_id: conversationOwner(c),
      created_at: await decryptContentField(`support conversation ${c.handle} created_at`, c.created_at_enc),
  });
  type ExportSupportMessageRow = {
    id: string; handle: string; sender_role: string; body_enc: Buffer | null; created_at: Date; ks: string;
  };
  const supportMessagePage = (last: ExportSupportMessageRow | null, size: number) =>
    client.query<ExportSupportMessageRow>(
      `select m.id, m.handle, m.sender_role, m.body_enc, m.created_at, m.created_at::text as ks
       from support_messages m join support_conversations c on c.handle = m.handle
       where c.initiative_id = $1 ${last ? 'and (m.created_at, m.id) > ($3::timestamptz, $4)' : ''}
       order by m.created_at, m.id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapSupportMessage = async (m: ExportSupportMessageRow) => ({
      id: m.id,
      handle: m.handle,
      sender_role: m.sender_role,
      created_at: m.created_at,
      body: await decryptContentField(`support message ${m.id}`, m.body_enc),
  });
  type ExportSupportNoteRow = { handle: string; note_enc: Buffer | null; updated_at_enc: Buffer | null };
  const supportNotePage = (last: ExportSupportNoteRow | null, size: number) =>
    client.query<ExportSupportNoteRow>(
      `select n.handle, n.note_enc, n.updated_at_enc
       from support_notes n join support_conversations c on c.handle = n.handle
       where c.initiative_id = $1 ${last ? 'and n.handle > $3' : ''}
       order by n.handle limit $2`,
      last ? [initiativeId, size, last.handle] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapSupportNote = async (n: ExportSupportNoteRow) => ({
      handle: n.handle,
      updated_at: await decryptContentField(`support note ${n.handle} updated_at`, n.updated_at_enc),
      operator_work_product: true,
      note: await decryptContentField(`support note ${n.handle}`, n.note_enc),
  });

  // Post images and files, decrypted and written as separate files, each listed with its SHA-256.
  const attachments: LawfulExportAttachment[] = [];
  const attachmentIndex: Array<Record<string, unknown>> = [];
  const keepAttachment = async (a: LawfulExportAttachment): Promise<void> => {
    if (attachmentSink) await attachmentSink(a);
    else attachments.push(a);
  };
  const decryptAttachmentBytes = async (label: string, enc: Buffer | null): Promise<Buffer | null> => {
    if (!enc) return null;
    try {
      return await unwrapper.decryptBytes(contentDekRef, enc);
    } catch (err) {
      throw new LawfulExportDecryptError(label, err);
    }
  };
  for (const img of (
    await client.query<{ post_id: string; mime_type_enc: Buffer | null; bytes_enc: Buffer | null }>(
      `select pi.post_id, pi.mime_type_enc, pi.bytes_enc
       from post_images pi join posts p on p.id = pi.post_id where p.initiative_id = $1 order by pi.post_id`,
      [initiativeId],
    )
  ).rows) {
    const bytes = await decryptAttachmentBytes(`post_image ${img.post_id}`, img.bytes_enc);
    const file = `${companionDir}/image-${img.post_id}`;
    attachmentIndex.push({
      kind: 'image',
      post_id: img.post_id,
      mime_type: await decryptContentField(`post_image ${img.post_id} mime`, img.mime_type_enc),
      companion_file: bytes ? file : null,
      sha256: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
    });
    if (bytes) await keepAttachment({ file, bytes });
  }
  for (const f of (
    await client.query<{ post_id: string; file_name_enc: Buffer | null; byte_size_enc: Buffer | null; bytes_enc: Buffer | null }>(
      `select pf.post_id, pf.file_name_enc, pf.byte_size_enc, pf.bytes_enc
       from post_files pf join posts p on p.id = pf.post_id where p.initiative_id = $1 order by pf.post_id`,
      [initiativeId],
    )
  ).rows) {
    const bytes = await decryptAttachmentBytes(`post_file ${f.post_id}`, f.bytes_enc);
    const file = `${companionDir}/file-${f.post_id}`;
    attachmentIndex.push({
      kind: 'file',
      post_id: f.post_id,
      original_filename: await decryptContentField(`post_file ${f.post_id} name`, f.file_name_enc),
      byte_size: await decryptContentField(`post_file ${f.post_id} size`, f.byte_size_enc),
      companion_file: bytes ? file : null,
      sha256: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
    });
    if (bytes) await keepAttachment({ file, bytes });
  }

  // Which member removed a post, and when it was written and removed, never what it said. A removal is
  // kept only until it is dismissed, so this list is partial.
  type ExportDeletionRow = {
    id: string; deleted_by_participant_id: string | null; post_created_at: Date; created_at: Date; ks: string;
  };
  const deletionPage = (last: ExportDeletionRow | null, size: number) =>
    client.query<ExportDeletionRow>(
      `select id, deleted_by_participant_id, post_created_at, created_at, post_created_at::text as ks
       from post_deletions
       where initiative_id = $1 ${last ? 'and (post_created_at, id) > ($3::timestamptz, $4)' : ''}
       order by post_created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapDeletion = (r: ExportDeletionRow) => ({
    id: r.id,
    deleted_by_participant_id: r.deleted_by_participant_id,
    post_created_at: r.post_created_at,
    created_at: r.created_at,
  });

  // Who agreed with which post, and each bookmark with its owner and name, decrypted. A name sealed on
  // its maker's device is exported as stored.
  type ExportAgreementRow = { post_id: string; participant_id: string | null; member_link: string | null; created_at_enc: Buffer | null; rk: string };
  const agreementPage = (last: ExportAgreementRow | null, size: number) =>
    client.query<ExportAgreementRow>(
      `select pa.post_id, pa.participant_id, pa.member_link, pa.created_at_enc, coalesce(pa.member_link, pa.participant_id::text) as rk
       from post_agreements pa join posts p on p.id = pa.post_id
       where p.initiative_id = $1 ${last ? 'and (pa.post_id, coalesce(pa.member_link, pa.participant_id::text)) > ($3::uuid, $4::text)' : ''}
       order by pa.post_id, coalesce(pa.member_link, pa.participant_id::text) limit $2`,
      last ? [initiativeId, size, last.post_id, last.rk] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapAgreement = async (a: ExportAgreementRow) => {
    const owner = scopedOwner('agreement', a.post_id, a);
    return {
      post_id: a.post_id,
      participant_id: owner,
      created_at: await decryptContentField(`post_agreement ${a.post_id}/${owner ?? a.rk}`, a.created_at_enc),
    };
  };
  type ExportBookmarkRow = {
    post_id: string;
    scope: string;
    owner_role: string;
    owner_participant_id: string | null;
    owner_link: string | null;
    rk: string;
    name_enc: Buffer | null;
    high_priority: boolean;
    name_sealed: boolean;
  };
  const bookmarkPage = (last: ExportBookmarkRow | null, size: number) =>
    client.query<ExportBookmarkRow>(
      `select b.post_id, b.scope, b.owner_role, b.owner_participant_id, b.owner_link, b.name_enc, b.high_priority, b.name_sealed,
              coalesce(b.owner_participant_id::text, b.owner_link, b.scope) as rk
       from post_bookmarks b join posts p on p.id = b.post_id
       where p.initiative_id = $1
         ${last ? 'and (b.post_id, coalesce(b.owner_participant_id::text, b.owner_link, b.scope)) > ($3::uuid, $4::text)' : ''}
       order by b.post_id, coalesce(b.owner_participant_id::text, b.owner_link, b.scope) limit $2`,
      last ? [initiativeId, size, last.post_id, last.rk] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapBookmark = async (b: ExportBookmarkRow) => ({
      post_id: b.post_id,
      scope: b.scope,
      owner_role: b.owner_role,
      owner_participant_id: b.owner_link ? scopedOwner('bookmark', b.post_id, { participant_id: null, member_link: b.owner_link }) : b.owner_participant_id,
      high_priority: b.high_priority,
      name: await decryptContentField(`post_bookmark ${b.post_id}`, b.name_enc),
      name_sealed: b.name_sealed,
  });

  // Which member each post named.
  type ExportMentionRow = { post_id: string; participant_id: string };
  const mentionPage = (last: ExportMentionRow | null, size: number) =>
    client.query<ExportMentionRow>(
      `select m.post_id, m.participant_id
       from post_mentions m join posts p on p.id = m.post_id
       where p.initiative_id = $1
         ${last ? 'and (m.post_id, m.participant_id) > ($3, $4)' : ''}
       order by m.post_id, m.participant_id limit $2`,
      last ? [initiativeId, size, last.post_id, last.participant_id] : [initiativeId, size],
    ).then((r) => r.rows);

  // Attempts to replace the organizer and offers to hand the seat over: who asked, who agreed or stopped
  // it, and what happened. The outgoing organizer's password hash is left out.
  type ExportReissueRow = {
    id: string;
    requested_by_participant_id: string;
    approved_by_participant_id: string | null;
    cancelled_by_participant_id: string | null;
    status: string;
    eligible_at: Date | null;
    frozen_at: Date | null;
    decided_at: Date | null;
    reclaimed_at: Date | null;
    created_at: Date;
    ks: string;
  };
  const reissuePage = (last: ExportReissueRow | null, size: number) =>
    client.query<ExportReissueRow>(
      `select id, requested_by_participant_id, approved_by_participant_id, cancelled_by_participant_id,
              status, eligible_at, frozen_at, decided_at, reclaimed_at, created_at, created_at::text as ks
       from organizer_key_reissues
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportHandoverRow = {
    id: string;
    from_credential_id: string;
    from_participant_id: string;
    to_participant_id: string;
    stay_co_organizer: boolean;
    status: string;
    created_at: Date;
    expires_at: Date;
    decided_at: Date | null;
    reclaimed_at: Date | null;
    ks: string;
  };
  const handoverPage = (last: ExportHandoverRow | null, size: number) =>
    client.query<ExportHandoverRow>(
      `select id, from_credential_id, from_participant_id, to_participant_id, stay_co_organizer, status,
              created_at, expires_at, decided_at, reclaimed_at, created_at::text as ks
       from organizer_handover_offers
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);

  // The fingerprints of work identities that confirmed a membership, never linked to a member, and the
  // weekly count of in-person vouches by each organizer and co-organizer, never who. Signing keys and
  // spent vouch and join records are left out.
  type ExportConfirmedIdentityRow = { digest: string };
  const confirmedIdentityPage = (last: ExportConfirmedIdentityRow | null, size: number) =>
    client.query<ExportConfirmedIdentityRow>(
      `select digest from confirmed_identities
       where initiative_id = $1 ${last ? 'and digest > $3' : ''}
       order by digest limit $2`,
      last ? [initiativeId, size, last.digest] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportVouchWeekRow = { participant_id: string; week: number; count: number };
  const vouchWeekPage = (last: ExportVouchWeekRow | null, size: number) =>
    client.query<ExportVouchWeekRow>(
      `select participant_id, week, count from vouch_lead_weekly
       where initiative_id = $1 ${last ? 'and (participant_id, week) > ($3::uuid, $4::integer)' : ''}
       order by participant_id, week limit $2`,
      last ? [initiativeId, size, last.participant_id, last.week] : [initiativeId, size],
    ).then((r) => r.rows);

  // Participation over time, with totals and never a member, and each member's two answers to a running
  // majority check and from when each counts.
  type ExportParticipationRow = { id: string; created_at: Date; entry_enc: Buffer; audience: string; ks: string };
  const participationPage = (last: ExportParticipationRow | null, size: number) =>
    client.query<ExportParticipationRow>(
      `select id, created_at, entry_enc, audience, created_at::text as ks from participation_events
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportTestRow = { member_link: string; committed_from: Date | null; took_part_from: Date | null };
  const testPage = (last: ExportTestRow | null, size: number) =>
    client.query<ExportTestRow>(
      `select member_link, committed_from, took_part_from
       from test_commitments
       where initiative_id = $1 ${last ? 'and member_link > $3' : ''}
       order by member_link limit $2`,
      last ? [initiativeId, size, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);

  // Members' conversations with the organizing team, decrypted, with meeting invitations, and the weekly
  // totals of those conversations. End-to-end encrypted messages are exported as stored.
  type ExportTeamMessageRow = { id: string; member_id: string | null; member_link: string | null; author_id: string | null; created_at: Date; edited_at: Date | null; body_enc: Buffer; meeting_enc: Buffer | null; trust_share_enc: Buffer | null; answered_at: Date | null; body_sealed: boolean; franking_tag_enc: Buffer | null; ks: string };
  const teamMessagePage = (last: ExportTeamMessageRow | null, size: number) =>
    client.query<ExportTeamMessageRow>(
      `select id, member_id, member_link, author_id, created_at, edited_at, body_enc, meeting_enc, trust_share_enc, answered_at, body_sealed, franking_tag_enc, created_at::text as ks from team_messages
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportConversationWeekRow = { week: number; count: number };
  const conversationWeekPage = (last: ExportConversationWeekRow | null, size: number) =>
    client.query<ExportConversationWeekRow>(
      `select week, count from organizing_conversations_weekly
       where initiative_id = $1 ${last ? 'and week > $3::integer' : ''}
       order by week limit $2`,
      last ? [initiativeId, size, last.week] : [initiativeId, size],
    ).then((r) => r.rows);

  // Answers to meetings of the organizing team, events for verified members only with their answers, and
  // strike shifts with their sign-ups, decrypted.
  type ExportRoomAnswerRow = { post_id: string; participant_id: string | null; member_link: string | null; answer: string; answered_at: Date; rk: string };
  const roomAnswerPage = (last: ExportRoomAnswerRow | null, size: number) =>
    client.query<ExportRoomAnswerRow>(
      `select post_id, participant_id, member_link, answer, answered_at, coalesce(member_link, participant_id::text) as rk from room_meeting_answers
       where initiative_id = $1 ${last ? 'and (post_id, coalesce(member_link, participant_id::text)) > ($3::uuid, $4::text)' : ''}
       order by post_id, coalesce(member_link, participant_id::text) limit $2`,
      last ? [initiativeId, size, last.post_id, last.rk] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportVerifiedEventRow = { kind: string; event_enc: Buffer; created_at: Date };
  const verifiedEventPage = (last: ExportVerifiedEventRow | null, size: number) =>
    client.query<ExportVerifiedEventRow>(
      `select kind, event_enc, created_at from verified_events
       where initiative_id = $1 ${last ? 'and kind > $3' : ''}
       order by kind limit $2`,
      last ? [initiativeId, size, last.kind] : [initiativeId, size],
    ).then((r) => r.rows);
  type ExportVerifiedAnswerRow = {
    kind: string; member_link: string;
    committed_from: Date | null; took_part_from: Date | null; checked_in_at: Date | null;
  };
  const verifiedAnswerPage = (last: ExportVerifiedAnswerRow | null, size: number) =>
    client.query<ExportVerifiedAnswerRow>(
      `select kind, member_link, committed_from, took_part_from, checked_in_at
       from verified_event_answers
       where initiative_id = $1 ${last ? 'and (kind, member_link) > ($3, $4)' : ''}
       order by kind, member_link limit $2`,
      last ? [initiativeId, size, last.kind, last.member_link] : [initiativeId, size],
    ).then((r) => r.rows);

  type ExportShiftRow = { id: string; scope: string; shift_enc: Buffer; created_at: Date };
  const shiftPage = (last: ExportShiftRow | null, size: number) =>
    client.query<ExportShiftRow>(
      `select id, scope, shift_enc, created_at from strike_shifts
       where initiative_id = $1 ${last ? 'and id > $3::uuid' : ''}
       order by id limit $2`,
      last ? [initiativeId, size, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  type ExportShiftSignupRow = { shift_id: string; participant_id: string | null; member_link: string | null; signed_up_at: Date; rk: string };
  const shiftSignupPage = (last: ExportShiftSignupRow | null, size: number) =>
    client.query<ExportShiftSignupRow>(
      `select shift_id, participant_id, member_link, signed_up_at, coalesce(member_link, participant_id::text) as rk from strike_shift_signups
       where initiative_id = $1 ${last ? 'and (shift_id, coalesce(member_link, participant_id::text)) > ($3::uuid, $4::text)' : ''}
       order by shift_id, coalesce(member_link, participant_id::text) limit $2`,
      last ? [initiativeId, size, last.shift_id, last.rk] : [initiativeId, size],
    ).then((r) => r.rows);

  // Nominations of someone a member would go to: the pair, decrypted, and when each was made and expires.
  // The fingerprints that let the server count them are left out.
  type ExportTrustRow = { id: string; pair_enc: Buffer; created_at: Date; expires_at: Date; ks: string };
  const trustPage = (last: ExportTrustRow | null, size: number) =>
    client.query<ExportTrustRow>(
      `select id, pair_enc, created_at, expires_at, created_at::text as ks from trust_nominations
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);

  // Addresses barred from joining the group, as a one-way keyed hash with a decrypted label. The address
  // itself is not stored.
  type ExportBlocklistRow = { email_digest: string; label_enc: Buffer | null; created_at_enc: Buffer | null };
  const blocklistPage = (last: ExportBlocklistRow | null, size: number) =>
    client.query<ExportBlocklistRow>(
      `select email_digest, label_enc, created_at_enc from initiative_email_blocklist
       where initiative_id = $1 ${last ? 'and email_digest > $3' : ''}
       order by email_digest limit $2`,
      last ? [initiativeId, size, last.email_digest] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapBlocklistEntry = async (b: ExportBlocklistRow) => ({
      email_digest: b.email_digest,
      label: await decryptContentField('email blocklist label', b.label_enc),
      created_at: await decryptContentField('email blocklist created_at', b.created_at_enc),
  });

  // The organizer's sign-in records: when each was created and revoked, and what was attested and
  // accepted. The key hash is left out.
  type ExportCredentialRow = {
    id: string;
    participant_id: string | null;
    created_at: Date;
    revoked_at: Date | null;
    signup_meta_enc: Buffer | null;
    ks: string;
  };
  const credentialPage = (last: ExportCredentialRow | null, size: number) =>
    client.query<ExportCredentialRow>(
      `select id, participant_id, created_at, revoked_at, signup_meta_enc, created_at::text as ks
       from organizer_credentials
       where initiative_id = $1 ${last ? 'and (created_at, id) > ($3::timestamptz, $4)' : ''}
       order by created_at, id limit $2`,
      last ? [initiativeId, size, last.ks, last.id] : [initiativeId, size],
    ).then((r) => r.rows);
  const mapCredential = async (c: ExportCredentialRow) => {
      const raw = await decryptContentField(`organizer_credential ${c.id} signup_meta`, c.signup_meta_enc);
      const meta = raw ? parseExportObject<ParticipantSignupMeta>(`organizer_credential ${c.id} signup_meta`, raw) : {};
      return {
        id: c.id,
        participant_id: c.participant_id,
        created_at: c.created_at,
        revoked_at: c.revoked_at,
        age_attested_at: meta.ageAttestedAt ?? null,
        us_attested_at: meta.usAttestedAt ?? null,
        terms_version: meta.termsVersion ?? null,
        terms_accepted_at: meta.termsAcceptedAt ?? null,
        terms_sha256: meta.termsSha256 ?? null,
        terms_language: meta.termsLanguage ?? null,
      };
  };

  // The payload is written in a fixed key order, and its SHA-256 is computed over exactly the bytes
  // written. Each table's count in the manifest comes from the rows written.
  const counts: Record<string, number> = {};
  const walk = <T,>(
    page: (last: T | null, size: number) => Promise<T[]>,
    onRow: (row: T) => Promise<void> | void,
  ): Promise<void> => forEachPage(page, onRow, opts.pageSize ?? EXPORT_PAGE_SIZE);
  const buffered: string[] = [];
  const payloadWriter = createPayloadWriter(payloadSink ?? ((chunk) => buffered.push(chunk)));
  payloadWriter.begin();
  payloadWriter.field('exportedAt', opts.generatedAt);
  payloadWriter.field('initiative', initiative);
  counts.organizerCredentials = await payloadWriter.rows('organizerCredentials', (emit) =>
    walk(credentialPage, async (row) => emit(await mapCredential(row))),
  );
  counts.participants = await payloadWriter.rows('participants', (emit) =>
    walk(participantPage, async (row) => emit(await mapParticipant(row))),
  );
  counts.emailBlocklist = await payloadWriter.rows('emailBlocklist', (emit) =>
    walk(blocklistPage, async (row) => emit(await mapBlocklistEntry(row))),
  );
  counts.posts = await payloadWriter.rows('posts', (emit) =>
    walk(postPage, async (row) => emit(await mapPost(row))),
  );
  counts.pollResponses = await payloadWriter.rows('pollResponses', (emit) =>
    walk(pollResponsePage, (row) => {
      emit({
        poll_id: row.poll_id,
        participant_id: pollOwner(row),
        option_index: row.option_index,
        responded_at: row.responded_at,
        choices: row.choices,
        ratings: row.ratings,
      });
    }),
  );
  counts.postAgreements = await payloadWriter.rows('postAgreements', (emit) =>
    walk(agreementPage, async (row) => emit(await mapAgreement(row))),
  );
  counts.postBookmarks = await payloadWriter.rows('postBookmarks', (emit) =>
    walk(bookmarkPage, async (row) => emit(await mapBookmark(row))),
  );
  await payloadWriter.rows('postDeletions', (emit) =>
    walk(deletionPage, (row) => {
      emit(mapDeletion(row));
    }),
  );
  counts.reports = await payloadWriter.rows('reports', (emit) =>
    walk(reportPage, async (row) => emit(await mapReport(row))),
  );
  counts.withheldCases = await payloadWriter.rows('withheldCases', (emit) =>
    walk(withheldCasePage, ({ ks: _ks, ...row }) => {
      emit(row);
    }),
  );
  await payloadWriter.object('commitments', async (nested) => {
    counts.strikeCommitments = await nested.rows('strike', (emit) =>
      walk(strikePage, (row) => {
        emit(mapStrike(row));
      }),
    );
    counts.meetingCommitments = await nested.rows('meeting', (emit) =>
      walk(meetingPage, async (r) => {
        const owner = answerOwner(r, fixedOwners.get('meeting'));
        emit({
          participant_id: owner,
          committed_at: await decryptContentField(`meeting commitment ${owner ?? r.member_link}`, r.committed_at_enc),
        });
      }),
    );
    counts.authorizationPledges = await nested.rows('pledges', (emit) =>
      walk(pledgePage, async (r) => {
        const owner = answerOwner(r, fixedOwners.get('pledge'));
        emit({
          participant_id: owner,
          pledged_at: await decryptContentField(`pledge ${owner ?? r.member_link}`, r.pledged_at_enc),
        });
      }),
    );
  });
  counts.organizerContacts = await payloadWriter.rows('organizerContacts', async (emit) => {
    for (const row of organizerContactRows) emit(await mapOrganizerContact(row));
  });
  counts.pushSubscriptions = await payloadWriter.rows('pushSubscriptions', (emit) =>
    walk(pushPage, async (row) => emit(await mapPush(row))),
  );
  counts.documents = await payloadWriter.rows('documents', (emit) =>
    walk(documentPage, async (row) => emit(await mapDocument(row))),
  );
  counts.documentSuggestions = await payloadWriter.rows('documentSuggestions', (emit) =>
    walk(suggestionPage, async (row) => emit(await mapSuggestion(row))),
  );
  counts.supportConversations = await payloadWriter.rows('supportConversations', (emit) =>
    walk(conversationPage, async (row) => emit(await mapConversation(row))),
  );
  counts.supportMessages = await payloadWriter.rows('supportMessages', (emit) =>
    walk(supportMessagePage, async (row) => emit(await mapSupportMessage(row))),
  );
  counts.supportNotes = await payloadWriter.rows('supportNotes', (emit) =>
    walk(supportNotePage, async (row) => emit(await mapSupportNote(row))),
  );
  counts.attachments = await payloadWriter.rows('attachments', async (emit) => {
    for (const entry of attachmentIndex) emit(entry);
  });
  counts.postMentions = await payloadWriter.rows('postMentions', (emit) =>
    walk(mentionPage, (row) => {
      emit({ post_id: row.post_id, participant_id: row.participant_id });
    }),
  );
  counts.organizerKeyReissues = await payloadWriter.rows('organizerKeyReissues', (emit) =>
    walk(reissuePage, (row) => {
      emit({
        id: row.id,
        requested_by_participant_id: row.requested_by_participant_id,
        approved_by_participant_id: row.approved_by_participant_id,
        cancelled_by_participant_id: row.cancelled_by_participant_id,
        status: row.status,
        eligible_at: row.eligible_at,
        frozen_at: row.frozen_at,
        decided_at: row.decided_at,
        created_at: row.created_at,
        reclaimed_at: row.reclaimed_at,
      });
    }),
  );
  counts.organizerHandoverOffers = await payloadWriter.rows('organizerHandoverOffers', (emit) =>
    walk(handoverPage, (row) => {
      emit({
        id: row.id,
        from_credential_id: row.from_credential_id,
        from_participant_id: row.from_participant_id,
        to_participant_id: row.to_participant_id,
        stay_co_organizer: row.stay_co_organizer,
        status: row.status,
        created_at: row.created_at,
        expires_at: row.expires_at,
        decided_at: row.decided_at,
        reclaimed_at: row.reclaimed_at,
      });
    }),
  );
  counts.confirmedIdentities = await payloadWriter.rows('confirmedIdentities', (emit) =>
    walk(confirmedIdentityPage, (row) => {
      emit({ digest: row.digest });
    }),
  );
  counts.vouchLeadWeekly = await payloadWriter.rows('vouchLeadWeekly', (emit) =>
    walk(vouchWeekPage, (row) => {
      emit({
        participant_id: row.participant_id,
        week: row.week,
        week_starts_at: new Date(epochStartMs(row.week)).toISOString().slice(0, 10),
        count: row.count,
      });
    }),
  );
  counts.participationEvents = await payloadWriter.rows('participationEvents', (emit) =>
    walk(participationPage, async (row) => {
      const raw = await decryptContentField(`participation_event ${row.id}`, row.entry_enc);
      emit({ id: row.id, created_at: row.created_at, entry: raw ? parseExportObject<Record<string, unknown>>(`participation_event ${row.id}`, raw) : null, audience: row.audience });
    }),
  );
  counts.testCommitments = await payloadWriter.rows('testCommitments', (emit) =>
    walk(testPage, (row) => {
      emit({ participant_id: answerOwner(row, fixedOwners.get('test')), committed_from: row.committed_from, took_part_from: row.took_part_from });
    }),
  );
  counts.teamMessages = await payloadWriter.rows('teamMessages', (emit) =>
    walk(teamMessagePage, async (row) => {
      emit({
        id: row.id,
        member_id: row.member_id ?? (row.member_link ? answerOwner({ member_link: row.member_link }, fixedOwners.get('team')) : null),
        author_id: row.author_id ?? (row.member_id ?? (row.member_link ? fixedOwners.get('team')?.get(row.member_link) ?? null : null)),
        created_at: row.created_at,
        body: await decryptContentField(`team_message ${row.id}`, row.body_enc),
        edited_at: row.edited_at,
        meeting: await (async () => {
          const raw = row.meeting_enc ? await decryptContentField(`team_message ${row.id} meeting`, row.meeting_enc) : null;
          return raw === null ? null : JSON.parse(raw);
        })(),
        trust_share: await (async () => {
          const raw = row.trust_share_enc ? await decryptContentField(`team_message ${row.id} trust share`, row.trust_share_enc) : null;
          return raw === null ? null : JSON.parse(raw);
        })(),
        answered_at: row.answered_at,
        body_sealed: row.body_sealed,
        franking_tag: await decryptContentField(`team_message ${row.id} franking_tag`, row.franking_tag_enc),
      });
    }),
  );
  counts.organizingConversationsWeekly = await payloadWriter.rows('organizingConversationsWeekly', (emit) =>
    walk(conversationWeekPage, (row) => {
      emit({ week: row.week, week_starts_at: new Date(epochStartMs(row.week)).toISOString().slice(0, 10), count: row.count });
    }),
  );
  counts.trustNominations = await payloadWriter.rows('trustNominations', (emit) =>
    walk(trustPage, async (row) => {
      const raw = await decryptContentField(`trust_nomination ${row.id}`, row.pair_enc);
      const pair = raw !== null ? parseExportObject<{ nominator?: string; nominee?: string }>(`trust_nomination ${row.id}`, raw) : {};
      emit({ id: row.id, nominator_id: pair.nominator ?? null, nominee_id: pair.nominee ?? null, created_at: row.created_at, expires_at: row.expires_at });
    }),
  );
  counts.roomMeetingAnswers = await payloadWriter.rows('roomMeetingAnswers', (emit) =>
    walk(roomAnswerPage, (row) => {
      emit({ post_id: row.post_id, participant_id: scopedOwner('room', row.post_id, row), answer: row.answer, answered_at: row.answered_at });
    }),
  );
  counts.verifiedEvents = await payloadWriter.rows('verifiedEvents', (emit) =>
    walk(verifiedEventPage, async (row) => {
      const raw = await decryptContentField(`verified_event ${row.kind}`, row.event_enc);
      emit({ kind: row.kind, created_at: row.created_at, event: raw === null ? null : parseExportObject<Record<string, unknown>>(`verified_event ${row.kind}`, raw) });
    }),
  );
  counts.verifiedEventAnswers = await payloadWriter.rows('verifiedEventAnswers', (emit) =>
    walk(verifiedAnswerPage, (row) => {
      emit({ kind: row.kind, participant_id: answerOwner(row, fixedOwners.get(`verified:${row.kind}`)), committed_from: row.committed_from, took_part_from: row.took_part_from, checked_in_at: row.checked_in_at });
    }),
  );
  counts.strikeShifts = await payloadWriter.rows('strikeShifts', (emit) =>
    walk(shiftPage, async (row) => {
      const raw = await decryptContentField(`strike_shift ${row.id}`, row.shift_enc);
      emit({ id: row.id, scope: row.scope, created_at: row.created_at, shift: raw === null ? null : parseExportObject<Record<string, unknown>>(`strike_shift ${row.id}`, raw) });
    }),
  );
  counts.strikeShiftSignups = await payloadWriter.rows('strikeShiftSignups', (emit) =>
    walk(shiftSignupPage, (row) => {
      emit({ shift_id: row.shift_id, participant_id: scopedOwner('shift', row.shift_id, row), signed_up_at: row.signed_up_at });
    }),
  );
  payloadWriter.end();
  if (unmatchedAnswers > 0) {
    warnings.push(`${unmatchedAnswers} answer row(s) are stored under a fingerprint that matches no member on the roster, exported with a null participant_id`);
  }

  const payloadSha256 = payloadWriter.digest();

  // The archive hash covers the manifest (case, who ran it, approvers, counts) and the payload hash, and
  // is the value the legal-request log records for this export.
  const envelope = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    tool: 'frozen-initiative-export' as const,
    initiativeId,
    caseRef: opts.caseRef,
    runBy: opts.runBy,
    generatedAt: opts.generatedAt,
    legalHold: true as const,
    approvedBy,
    attemptId,
    counts,
    warnings,
    payloadSha256,
  };
  const archiveSha256 = createHash('sha256').update(stableStringify(envelope)).digest('hex');
  const manifest: LawfulExportManifest = { ...envelope, archiveSha256 };
  const bundle: LawfulExport = {
    manifest,
    payloadText: payloadSink ? null : buffered.join(''),
    attachments,
  };

  if (publish) await publish(bundle);

  // An export written to a temporary path is recorded as staged, and as finished only once its file is in
  // its final place. Until then it is listed as incomplete.
  const completedAction = publish ? 'export-staged' : 'export';
  await appendLawfulAccessLog(client, {
    initiativeId,
    caseRef: opts.caseRef,
    runBy: opts.runBy,
    generatedAt: opts.generatedAt,
    action: completedAction,
    recordCounts: counts,
    payloadSha256: archiveSha256,
    attemptId,
  }, { tailFrom: db });
  await client.query('commit');

    return bundle;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
