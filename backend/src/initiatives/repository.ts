// The database reads and writes for a group's own record and its group-wide lists. Most of the record is
// encrypted with the group's content key and decrypted on the server when read. Some fields can also be
// sealed in an organizer's browser first, so that only members' devices can read them.
import { nameColumns, sealedNameOf, type NameKey, type SealedName } from '../participants/username.js';
import { SEALED_TEXT } from '../posts/sealedText.js';
import type { Pool, PoolClient } from 'pg';
import { generateInitiativeId } from './id.js';
import { generateInviteEnding } from './inviteEnding.js';
import { erasableAtSql, PAST_EVENT_GRACE_DAYS } from '../deletion/inactivityClock.js';
import type { Industry } from './industries.js';
import { DEFAULT_AVATAR } from '../avatars.js';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import { UsernameTakenError } from '../participants/repository.js';
import { bumpMetricCounter } from '../metrics/counters.js';
import { pauseReference } from './pauseReference.js';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;

const UNIQUE_VIOLATION = '23505';
const MAX_ID_ATTEMPTS = 5;

export type InitiativeKeyManager = Pick<ApiKeyManager, 'wrapDek' | 'deriveDekSubkey'> &
  Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

type DetailDecryptor = Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export interface InitiativeDetailMeta {
  strikeEnd?: string | null;
  meetingEnd?: string | null;
  strikeDetailsSealed?: boolean;
  meetingDetailsSealed?: boolean;
  checkinStartedAt?: string | null;
  checkinStrikeDate?: string | null;
  estimatedUnitSize?: number | null;
  entraTenantId?: string | null;
  checkinCode?: string | null;
  verificationMethod?: VerificationMethod;
  industry?: Industry | null;
  hasExistingUnion?: boolean;
  unionDriveStartedAt?: string | null;
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  postingConfirmedOnly?: boolean;
  inviteEnding?: string;
  areas?: InitiativeArea[];
  coverageBuilding?: CoverageBuilding;
}

export interface InitiativeArea {
  id: string;
  name: string;
  estimate: number | null;
  nameSealed?: true;
}

export const COVERAGE_BUILDINGS = ['factory', 'office'] as const;
export type CoverageBuilding = (typeof COVERAGE_BUILDINGS)[number];

export interface InitiativeAreaSettings {
  areas: InitiativeArea[];
  building: CoverageBuilding | null;
}

export async function readInitiativeAreaSettings(client: Queryable, initiativeId: string, km: DetailDecryptor): Promise<InitiativeAreaSettings | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMeta(km, detail.dekRef, detail.metaEnc);
  const building = COVERAGE_BUILDINGS.find((b) => b === meta.coverageBuilding) ?? null;
  return { areas: Array.isArray(meta.areas) ? meta.areas : [], building };
}

export async function readInitiativeAreas(client: Queryable, initiativeId: string, km: DetailDecryptor): Promise<InitiativeArea[] | null> {
  return (await readInitiativeAreaSettings(client, initiativeId, km))?.areas ?? null;
}

export async function updateInitiativeAreas(
  client: Queryable,
  initiativeId: string,
  areas: InitiativeArea[],
  km: InitiativeKeyManager,
  building?: CoverageBuilding,
): Promise<InitiativeAreaSettings | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.areas = areas;
  if (building !== undefined) meta.coverageBuilding = building;
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
  return { areas, building: meta.coverageBuilding ?? null };
}

export async function decodeInitiativeDetailMeta(
  km: DetailDecryptor,
  dekRef: string,
  enc: Buffer | null,
): Promise<InitiativeDetailMeta> {
  if (!enc) return {};
  try {
    const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as InitiativeDetailMeta) : {};
  } catch {
    return {};
  }
}

export async function decodeInitiativeDetailMetaStrict(
  km: DetailDecryptor,
  dekRef: string,
  enc: Buffer | null,
): Promise<InitiativeDetailMeta> {
  if (!enc) return {};
  const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as unknown;
  if (!parsed || typeof parsed !== 'object') throw new Error('initiative detail blob is not a JSON object');
  return parsed as InitiativeDetailMeta;
}

export const DEFAULT_ORGANIZER_AVATAR = DEFAULT_AVATAR;

async function safeUnwrapText(km: DetailDecryptor, dekRef: string, enc: Buffer, fallback: string): Promise<string> {
  try {
    return await km.unwrapDek(dekRef, enc);
  } catch {
    return fallback;
  }
}

// A group of the in-person kind is the one kind created without proof of a workplace account or email, and
// it stores no domain. Its members join with the invite code alone.
export type VerificationMethod = 'sso_google' | 'sso_microsoft' | 'email_code' | 'in_person';

export function codeIsEnoughFor(method: VerificationMethod, codeIsEnough: boolean | undefined): boolean {
  return method === 'in_person' || codeIsEnough === true;
}

export interface CreateInitiativeParams {
  title: string;
  domain: string;
  verificationMethod: VerificationMethod;
  contentDekRef: string;
  contactDekRef: string;
  entraTenantId?: string;
  hasExistingUnion?: boolean;
  codeIsEnough?: boolean;
}

export interface Initiative {
  id: string;
  title: string;
  domain: string;
  description: string | null;
  descriptionSealed: boolean;
  verificationMethod: VerificationMethod;
  status: string;
  estimatedUnitSize: number | null;
  industry: Industry | null;
  hasExistingUnion: boolean;
  unionDriveStartedAt: Date | null;
  codeIsEnough: boolean;
  codeJoinPaused: boolean;
  postingConfirmedOnly: boolean;
  inviteEnding: string | null;
  contentDekRef: string;
  contactDekRef: string;
  entraTenantId: string | null;
  strikeDate: Date | null;
  strikeEnd: Date | null;
  strikeDetailsEnc: Buffer | null;
  strikeDetailsSealed: boolean;
  strikeRescheduledAt: Date | null;
  meetingDate: Date | null;
  meetingEnd: Date | null;
  meetingDetailsEnc: Buffer | null;
  meetingDetailsSealed: boolean;
  checkinEnabled: boolean;
  checkinActive: boolean;
  checkinCode: string | null;
  checkinStartedAt: Date | null;
  checkinStrikeDate: Date | null;
  organizerAvatar: string;
  organizerUsername: string | null;
  organizerEmblem: string | null;
  frozen: boolean;
  legalHold: boolean;
  frozenRef: string | null;
  pauseReference: string | null;
  lastOrganizerActivityAt: Date;
  closeRequestedAt: Date | null;
  createdAt: Date;
  historySealedAt: Date | null;
}

// Encrypted with the content key: the title, domain, description, strike and meeting details, and other
// settings. Stored plain: the status, strike and meeting dates, the check-in, freeze and legal-hold flags,
// a freeze's case reference, and when the group was created, last active and asked to close.
const INITIATIVE_COLUMNS = `id, title_enc, description_enc, description_sealed, domain_enc, status,
  content_dek_ref, contact_dek_ref,
  strike_date, strike_details_enc, strike_rescheduled_at, meeting_date, meeting_details_enc, checkin_enabled,
  checkin_active, detail_meta_enc, frozen, frozen_ref, legal_hold, last_organizer_activity_at, close_requested_at, created_at,
  history_sealed_at`;

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === UNIQUE_VIOLATION;
}

interface InitiativeRow {
  id: string;
  title_enc: Buffer | null;
  domain_enc: Buffer | null;
  description_enc: Buffer | null;
  description_sealed: boolean;
  status: string;
  content_dek_ref: string;
  contact_dek_ref: string;
  strike_date: Date | null;
  strike_details_enc: Buffer | null;
  strike_rescheduled_at: Date | null;
  meeting_date: Date | null;
  meeting_details_enc: Buffer | null;
  checkin_enabled: boolean;
  checkin_active: boolean;
  detail_meta_enc: Buffer | null;
  frozen: boolean;
  frozen_ref: string | null;
  legal_hold: boolean;
  last_organizer_activity_at: Date;
  close_requested_at: Date | null;
  created_at: Date;
  history_sealed_at: Date | null;
}

// The organizer's avatar, mark and optional display name are read from their own member seat and decrypted
// with the content key. A field that cannot be decrypted reads as a default instead of failing the read.
async function organizerIdentity(
  client: Queryable,
  initiativeId: string,
  contentDekRef: string,
  km: InitiativeKeyManager,
): Promise<{ avatar: string; username: string | null; emblem: string | null }> {
  const { rows } = await client.query<{ avatar_enc: Buffer | null; username_enc: Buffer | null; emblem_enc: Buffer | null }>(
    'select avatar_enc, username_enc, emblem_enc from participants where initiative_id = $1 and is_organizer limit 1',
    [initiativeId],
  );
  const row = rows[0];
  if (!row) return { avatar: DEFAULT_ORGANIZER_AVATAR, username: null, emblem: null };
  const unwrap = async (enc: Buffer | null): Promise<string | null> => {
    if (!enc) return null;
    try {
      return await km.unwrapDek(contentDekRef, enc);
    } catch {
      return null;
    }
  };
  const [avatar, username, emblem] = await Promise.all([
    unwrap(row.avatar_enc),
    unwrap(row.username_enc),
    unwrap(row.emblem_enc),
  ]);
  return { avatar: avatar ?? DEFAULT_ORGANIZER_AVATAR, username, emblem };
}

export async function findOrganizerSealedName(
  client: Queryable,
  initiativeId: string,
  contentDekRef: string,
  km: InitiativeKeyManager,
): Promise<SealedName | null> {
  const { rows } = await client.query<{ handle: string; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
    'select handle, username_sealed, username_hash_enc from participants where initiative_id = $1 and is_organizer limit 1',
    [initiativeId],
  );
  const row = rows[0];
  return row ? sealedNameOf(km, contentDekRef, row.handle, row.username_sealed, row.username_hash_enc) : null;
}

async function toInitiative(row: InitiativeRow, km: InitiativeKeyManager, client: Queryable): Promise<Initiative> {
  const [detail, title, description, domain, organizer, pause] = await Promise.all([
    decodeInitiativeDetailMeta(km, row.content_dek_ref, row.detail_meta_enc),
    row.title_enc ? safeUnwrapText(km, row.content_dek_ref, row.title_enc, '[title unavailable]') : Promise.resolve(''),
    row.description_enc ? safeUnwrapText(km, row.content_dek_ref, row.description_enc, '[description unavailable]') : Promise.resolve(null),
    row.domain_enc ? safeUnwrapText(km, row.content_dek_ref, row.domain_enc, '[domain unavailable]') : Promise.resolve(''),
    organizerIdentity(client, row.id, row.content_dek_ref, km),
    pauseReference(
      { frozen: row.frozen, legalHold: row.legal_hold, frozenRef: row.frozen_ref, contentDekRef: row.content_dek_ref },
      km,
    ),
  ]);
  return {
    id: row.id,
    title,
    domain,
    description,
    descriptionSealed: row.description_sealed === true,
    verificationMethod: detail.verificationMethod ?? 'email_code',
    status: row.status,
    estimatedUnitSize: detail.estimatedUnitSize ?? null,
    industry: detail.industry ?? null,
    hasExistingUnion: detail.hasExistingUnion ?? false,
    unionDriveStartedAt: detail.unionDriveStartedAt ? new Date(detail.unionDriveStartedAt) : null,
    codeIsEnough: codeIsEnoughFor(detail.verificationMethod ?? 'email_code', detail.codeIsEnough),
    codeJoinPaused: detail.codeJoinPaused === true,
    postingConfirmedOnly: detail.postingConfirmedOnly === true,
    inviteEnding: detail.inviteEnding ?? null,
    contentDekRef: row.content_dek_ref,
    contactDekRef: row.contact_dek_ref,
    entraTenantId: detail.entraTenantId ?? null,
    strikeDate: row.strike_date,
    strikeEnd: detail.strikeEnd ? new Date(detail.strikeEnd) : null,
    strikeDetailsEnc: row.strike_details_enc,
    strikeDetailsSealed: row.strike_details_enc !== null && detail.strikeDetailsSealed === true,
    strikeRescheduledAt: row.strike_rescheduled_at,
    meetingDate: row.meeting_date,
    meetingEnd: detail.meetingEnd ? new Date(detail.meetingEnd) : null,
    meetingDetailsEnc: row.meeting_details_enc,
    meetingDetailsSealed: row.meeting_details_enc !== null && detail.meetingDetailsSealed === true,
    checkinEnabled: row.checkin_enabled,
    checkinActive: row.checkin_active,
    checkinCode: detail.checkinCode ?? null,
    checkinStartedAt: detail.checkinStartedAt ? new Date(detail.checkinStartedAt) : null,
    checkinStrikeDate: detail.checkinStrikeDate ? new Date(detail.checkinStrikeDate) : null,
    organizerAvatar: organizer.avatar,
    organizerUsername: organizer.username,
    organizerEmblem: organizer.emblem,
    frozen: row.frozen,
    legalHold: row.legal_hold,
    frozenRef: row.frozen_ref,
    pauseReference: pause,
    lastOrganizerActivityAt: row.last_organizer_activity_at,
    closeRequestedAt: row.close_requested_at,
    createdAt: row.created_at,
    historySealedAt: row.history_sealed_at,
  };
}

async function loadDetail(
  client: Queryable,
  initiativeId: string,
): Promise<{ dekRef: string; metaEnc: Buffer | null } | null> {
  const { rows } = await client.query<{ content_dek_ref: string; detail_meta_enc: Buffer | null }>(
    'select content_dek_ref, detail_meta_enc from initiatives where id = $1',
    [initiativeId],
  );
  const row = rows[0];
  return row ? { dekRef: row.content_dek_ref, metaEnc: row.detail_meta_enc } : null;
}

// Records that the organizer or an accepted co-organizer did something, which resets the inactivity clock
// for automatic deletion. Nothing is recorded while the group is frozen, under a legal hold or closing.
export async function touchOrganizerActivity(client: Queryable, initiativeId: string): Promise<void> {
  await client.query(
    `update initiatives set last_organizer_activity_at = now()
     where id = $1 and not (frozen or legal_hold or close_requested_at is not null or status = 'closing')`,
    [initiativeId],
  );
}

export async function touchLeadActivity(client: Queryable, initiativeId: string, participantId: string): Promise<void> {
  await client.query(
    `update initiatives set last_organizer_activity_at = now()
      where id = $1
        and not (frozen or legal_hold or close_requested_at is not null or status = 'closing')
        and exists (
          select 1 from participants p
           where p.id = $2 and p.initiative_id = $1 and (p.is_organizer or p.co_organizer_state = 'accepted')
        )`,
    [initiativeId, participantId],
  );
}

// Posting is blocked by an operator's freeze or by a legal hold. A change that must respect both runs
// under a lock on the group's row, and is refused while either is on or a close is pending. Once the
// group's history is marked sealed, a member's words in plain form are refused too.
export async function isInitiativeFrozen(client: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await client.query<{ blocked: boolean }>(
    'select (frozen or legal_hold) as blocked from initiatives where id = $1',
    [initiativeId],
  );
  return rows[0]?.blocked ?? false;
}

export async function mutateUnlessInitiativeFrozen<T>(pool: Pool, initiativeId: string, fn: (client: PoolClient) => Promise<T>): Promise<T | 'frozen'>;
export async function mutateUnlessInitiativeFrozen<T>(
  pool: Pool,
  initiativeId: string,
  fn: (client: PoolClient) => Promise<T>,
  opts: { plain: boolean },
): Promise<T | 'frozen' | 'plain_refused'>;
export async function mutateUnlessInitiativeFrozen<T>(
  pool: Pool,
  initiativeId: string,
  fn: (client: PoolClient) => Promise<T>,
  opts: { plain: boolean } = { plain: false },
): Promise<T | 'frozen' | 'plain_refused'> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string; history_sealed_at: Date | null }>(
      'select frozen, legal_hold, close_requested_at, status, history_sealed_at from initiatives where id = $1 for update',
      [initiativeId],
    );
    const row = rows[0];
    if (!row || row.frozen || row.legal_hold || row.close_requested_at !== null || row.status === 'closing') {
      await client.query('rollback');
      return 'frozen';
    }
    if (opts.plain && row.history_sealed_at !== null) {
      await client.query('rollback');
      return 'plain_refused';
    }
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

// Adds a new record under the group's row lock, and refuses it once a close is pending or under way. A
// freeze or legal hold does not refuse it, since neither destroys data.
export async function mutateUnlessInitiativeClosing<T>(
  pool: Pool,
  initiativeId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T | 'closing'> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ close_requested_at: Date | null; status: string }>(
      'select close_requested_at, status from initiatives where id = $1 for update',
      [initiativeId],
    );
    const row = rows[0];
    if (!row || row.close_requested_at !== null || row.status === 'closing') {
      await client.query('rollback');
      return 'closing';
    }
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

// Placing a freeze or legal hold and the notification sender's removal of a push subscription both take
// this lock, so the removal's check for a hold and the placing of one cannot overlap.
export async function lockHoldVsPushPrune(client: Queryable, initiativeId: string): Promise<void> {
  await client.query("select pg_advisory_xact_lock(hashtext('legal_hold_vs_push_prune'), hashtext($1))", [initiativeId]);
}

// The operator's freeze. It sets or clears only the freeze and the report case it was made on, never the
// legal hold.
export async function setInitiativeFrozen(
  client: Queryable,
  initiativeId: string,
  state: { frozen: true; caseRef: string } | { frozen: false },
): Promise<boolean> {
  await lockHoldVsPushPrune(client, initiativeId);
  const result = await client.query('update initiatives set frozen = $2, frozen_ref = $3 where id = $1', [
    initiativeId,
    state.frozen,
    state.frozen ? state.caseRef : null,
  ]);
  return (result.rowCount ?? 0) > 0;
}

// Records when a close was asked for, keeping the first time if asked again. The count after it gives the
// operator console the number of frozen groups, and leaves legal holds out of it.
export async function recordCloseIntent(client: Queryable, initiativeId: string): Promise<void> {
  await client.query('update initiatives set close_requested_at = now() where id = $1 and close_requested_at is null', [initiativeId]);
}

export async function countFrozenInitiatives(client: Queryable): Promise<number> {
  const { rows } = await client.query<{ count: string }>('select count(*)::int as count from initiatives where frozen');
  return Number(rows[0]?.count ?? 0);
}

// Lists the groups due for automatic deletion: no organizer activity for the set number of days, and no
// strike or meeting ahead or in the past week. A frozen group, or one under a legal hold, is never listed.
export async function findInactiveInitiativeIds(client: Queryable, days: number): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(
    `select id from initiatives
     where not frozen and not legal_hold
       and now() >= ${erasableAtSql('$1', '$2')}`,
    [days, PAST_EVENT_GRACE_DAYS],
  );
  return rows.map((row) => row.id);
}

// The organizer's avatar and mark are stored on their own member seat, encrypted with the content key.
async function setOrganizerMemberField(
  client: Queryable,
  initiativeId: string,
  column: 'avatar_enc' | 'emblem_enc',
  value: string | null,
  km: InitiativeKeyManager,
): Promise<void> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  const dekRef = rows[0]?.content_dek_ref;
  if (!dekRef) return;
  const enc = value === null ? null : await km.wrapDek(dekRef, value);
  await client.query(`update participants set ${column} = $2 where initiative_id = $1 and is_organizer`, [
    initiativeId,
    enc,
  ]);
}

export async function updateOrganizerAvatar(
  client: Queryable,
  initiativeId: string,
  avatar: string,
  km: InitiativeKeyManager,
): Promise<void> {
  await setOrganizerMemberField(client, initiativeId, 'avatar_enc', avatar, km);
}

export async function updateOrganizerEmblem(
  client: Queryable,
  initiativeId: string,
  emblem: string | null,
  km: InitiativeKeyManager,
): Promise<void> {
  await setOrganizerMemberField(client, initiativeId, 'emblem_enc', emblem, km);
}

// For reminders: the groups whose strike or meeting starts within the given hours, and strikes under way
// where check-in was never started. These read only group IDs and dates.

export interface StrikeReminderRow {
  id: string;
  strikeDate: Date;
}

export async function findStrikesNeedingReminder(client: Queryable, withinHours: number): Promise<StrikeReminderRow[]> {
  const { rows } = await client.query<{ id: string; strike_date: Date }>(
    `select id, strike_date from initiatives
     where status = 'strike_scheduled' and strike_date is not null
       and strike_date > now()
       and strike_date <= now() + make_interval(hours => $1)`,
    [withinHours],
  );
  return rows.map((row) => ({ id: row.id, strikeDate: row.strike_date }));
}

export interface MeetingReminderRow {
  id: string;
  meetingDate: Date;
}

export async function findMeetingsNeedingReminder(client: Queryable, withinHours: number): Promise<MeetingReminderRow[]> {
  const { rows } = await client.query<{ id: string; meeting_date: Date }>(
    `select id, meeting_date from initiatives
     where meeting_date is not null
       and meeting_date > now()
       and meeting_date <= now() + make_interval(hours => $1)`,
    [withinHours],
  );
  return rows.map((row) => ({ id: row.id, meetingDate: row.meeting_date }));
}

export async function findStrikesNeedingCheckinReminder(
  client: Queryable,
  withinHours: number,
): Promise<StrikeReminderRow[]> {
  const { rows } = await client.query<{ id: string; strike_date: Date }>(
    `select id, strike_date from initiatives
     where status = 'strike_scheduled' and strike_date is not null
       and checkin_enabled = false
       and strike_date <= now()
       and strike_date > now() - make_interval(hours => $1)`,
    [withinHours],
  );
  return rows.map((row) => ({ id: row.id, strikeDate: row.strike_date }));
}

export interface InactivityWarningRow {
  id: string;
  effectiveClock: Date;
}

// The groups whose automatic deletion is a few days away, for the organizer's warning. It uses the same
// deadline as the deletion itself, and leaves out frozen and held groups, which are not deleted.
export async function findInitiativesNearingInactivityDeletion(
  client: Queryable,
  deleteDays: number,
  warnGraceDays: number,
): Promise<InactivityWarningRow[]> {
  const { rows } = await client.query<{ id: string; erasable_at: Date }>(
    `select id, erasable_at from (
       select id, frozen, legal_hold, ${erasableAtSql('$1', '$3')} as erasable_at
       from initiatives
     ) sub
     -- A frozen or legally-held initiative is excluded from auto-delete
     -- (findInactiveInitiativeIds does the same), so it must not get a false
     -- "will be auto-deleted" warning.
     where not frozen and not legal_hold
       and now() >= erasable_at - make_interval(days => $2)
       and now() < erasable_at`,
    [deleteDays, warnGraceDays, PAST_EVENT_GRACE_DAYS],
  );
  return rows.map((row) => ({ id: row.id, effectiveClock: row.erasable_at }));
}

// Sets or clears the organizer's optional display name on their member seat. A typed name is stored
// encrypted, with keyed digests that keep names unique in the group. When the organizer's app sends a hash
// in place of the name, only that hash and its digest are stored.
export async function updateOrganizerUsername(
  client: Queryable,
  initiativeId: string,
  name: string | NameKey | null,
  km: InitiativeKeyManager,
  selfCopy: string | null = null,
): Promise<void> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  const dekRef = rows[0]?.content_dek_ref;
  if (!dekRef) return;
  const columns = name === null ? null : await nameColumns(km, dekRef, initiativeId, typeof name === 'string' ? { username: name } : name);
  const enc = columns?.usernameEnc ?? null;
  const digests = columns ? { usernameDigest: columns.usernameDigest, usernameHashDigest: columns.usernameHashDigest } : null;
  const hashEnc = columns?.usernameHashEnc ?? null;
  const selfEnc = selfCopy === null || name === null ? null : await km.wrapDek(dekRef, selfCopy);
  try {
    await client.query(
      `update participants set username_enc = $2, username_digest = $3, username_hash_digest = $4, username_hash_enc = $5,
              username_sealed = null, username_self = $6
        where initiative_id = $1 and is_organizer`,
      [initiativeId, enc, digests?.usernameDigest ?? null, digests?.usernameHashDigest ?? null, hashEnc, selfEnc],
    );
  } catch (err) {
    if (isUniqueViolation(err)) throw new UsernameTakenError('Username already taken for this initiative');
    throw err;
  }
}

// Saves a new group under a random ID, with its title, domain and settings encrypted with the content key.
// Two platform-wide totals that carry no group ID go up by one: groups per sign-in method, and groups that
// declared an existing union.
export async function insertInitiative(
  client: PoolClient,
  params: CreateInitiativeParams,
  km: InitiativeKeyManager,
): Promise<Initiative> {
  const titleEnc = await km.wrapDek(params.contentDekRef, params.title);
  const domainEnc = params.verificationMethod === 'in_person' ? null : await km.wrapDek(params.contentDekRef, params.domain);
  const hasExistingUnion = params.hasExistingUnion ?? false;
  const detailEnc = await km.wrapDek(
    params.contentDekRef,
    JSON.stringify({
      entraTenantId: params.entraTenantId ?? null,
      verificationMethod: params.verificationMethod,
      hasExistingUnion,
      industry: null,
      unionDriveStartedAt: null,
      ...(params.codeIsEnough === true && params.verificationMethod !== 'in_person' ? { codeIsEnough: true } : {}),
    } satisfies InitiativeDetailMeta),
  );
  for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
    const id = generateInitiativeId();
    {
      const { rows } = await client.query<InitiativeRow>(
        `insert into initiatives (id, title_enc, domain_enc, content_dek_ref, contact_dek_ref, detail_meta_enc)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (id) do nothing
         returning ${INITIATIVE_COLUMNS}`,
        [id, titleEnc, domainEnc, params.contentDekRef, params.contactDekRef, detailEnc],
      );
      const row = rows[0];
      if (!row) {
        if (attempt < MAX_ID_ATTEMPTS - 1) continue;
        throw new Error('Failed to generate a unique initiative id');
      }
      await bumpMetricCounter(client, 'verification_method', params.verificationMethod, 1);
      if (hasExistingUnion) await bumpMetricCounter(client, 'flag', 'has_existing_union', 1);
      return await toInitiative(row, km, client);
    }
  }
  throw new Error('Failed to generate a unique initiative id');
}

export async function findInitiativeById(client: Queryable, id: string, km: InitiativeKeyManager): Promise<Initiative | null> {
  const { rows } = await client.query<InitiativeRow>(
    `select ${INITIATIVE_COLUMNS} from initiatives where id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

// Day-of check-in. The code is kept in the encrypted settings with the strike it was issued for, so the
// organizers can show the same code all strike. Stopping pauses check-in and keeps the code, and rotating
// replaces it.
export async function startCheckin(client: Queryable, initiativeId: string, code: string, km: InitiativeKeyManager): Promise<void> {
  const { rows } = await client.query<{
    content_dek_ref: string;
    detail_meta_enc: Buffer | null;
    now: Date;
    strike_date: Date | null;
  }>('select content_dek_ref, detail_meta_enc, strike_date, now() as now from initiatives where id = $1', [
    initiativeId,
  ]);
  const row = rows[0];
  if (!row) return;
  const meta = await decodeInitiativeDetailMetaStrict(km, row.content_dek_ref, row.detail_meta_enc);
  meta.checkinCode = code;
  meta.checkinStartedAt = row.now.toISOString();
  meta.checkinStrikeDate = row.strike_date ? row.strike_date.toISOString() : null;
  const metaEnc = await km.wrapDek(row.content_dek_ref, JSON.stringify(meta));
  await client.query('update initiatives set checkin_active = true, checkin_enabled = true, detail_meta_enc = $2 where id = $1', [
    initiativeId,
    metaEnc,
  ]);
}

export async function rotateCheckinCode(client: Queryable, initiativeId: string, code: string, km: InitiativeKeyManager): Promise<void> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.checkinCode = code;
  const { rows } = await client.query<{ strike_date: Date | null }>(
    'select strike_date from initiatives where id = $1',
    [initiativeId],
  );
  meta.checkinStrikeDate = rows[0]?.strike_date ? rows[0].strike_date.toISOString() : null;
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
}

export async function stopCheckin(client: Queryable, initiativeId: string, km: InitiativeKeyManager): Promise<void> {
  void km;
  await client.query('update initiatives set checkin_active = false where id = $1', [initiativeId]);
}

export async function resumeCheckin(client: Queryable, initiativeId: string): Promise<void> {
  await client.query('update initiatives set checkin_active = true where id = $1', [initiativeId]);
}

// Sets or clears the group's description. Once it is stored sealed from a browser, a plain replacement is
// refused, so the server never comes to hold a readable version of it.
export async function updateInitiativeDescription(
  client: Queryable,
  initiativeId: string,
  description: string | null,
  km: InitiativeKeyManager,
  kind: { sealed?: boolean } = {},
): Promise<Initiative | null | 'sealed_text_required'> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const sealed = description !== null && kind.sealed === true;
  if (description !== null) {
    const { rows: stored } = await client.query<{ description_sealed: boolean }>('select description_sealed from initiatives where id = $1', [initiativeId]);
    const storedSealed = stored[0]?.description_sealed === true;
    if (storedSealed && !sealed) return 'sealed_text_required';
  }
  const descriptionEnc = description === null ? null : await km.wrapDek(detail.dekRef, description);
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives set description_enc = $2, description_sealed = $3 where id = $1 returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, descriptionEnc, sealed],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

// The union drive's settings, kept in the encrypted bundle: the estimated number of eligible coworkers,
// when the drive started, and the industry. Starting the drive and changing the industry also move
// platform-wide totals that carry no group ID.
export async function updateEstimatedUnitSize(
  client: Queryable,
  initiativeId: string,
  estimatedUnitSize: number | null,
  km: InitiativeKeyManager,
): Promise<Initiative | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.estimatedUnitSize = estimatedUnitSize;
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives set detail_meta_enc = $2 where id = $1 returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, metaEnc],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

export async function startUnionDrive(client: Queryable, initiativeId: string, km: InitiativeKeyManager): Promise<Initiative | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  if (meta.unionDriveStartedAt) return null;
  meta.unionDriveStartedAt = new Date().toISOString();
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
  await bumpMetricCounter(client, 'flag', 'union_drive_started', 1);
  return findInitiativeById(client, initiativeId, km);
}

export async function updateIndustry(
  client: Queryable,
  initiativeId: string,
  industry: Industry | null,
  km: InitiativeKeyManager,
): Promise<Initiative | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  const previous = meta.industry ?? null;
  if (previous !== industry) {
    if (previous) await bumpMetricCounter(client, 'industry', previous, -1);
    if (industry) await bumpMetricCounter(client, 'industry', industry, 1);
  }
  meta.industry = industry;
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
  return findInitiativeById(client, initiativeId, km);
}

// Schedules, reschedules or ends a strike. Details sealed in a browser are never replaced by plain ones,
// and ending a strike clears its date, details and check-in code.
export async function scheduleStrike(
  client: Queryable,
  initiativeId: string,
  strikeDate: Date,
  checkinEnabled: boolean | undefined,
  strikeDetails: string | null,
  strikeEnd: Date | null,
  km: InitiativeKeyManager,
  strikeDetailsSealed = false,
): Promise<Initiative | null | typeof SEALED_TEXT_REQUIRED> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  if (meta.strikeDetailsSealed === true && strikeDetails !== null && !strikeDetailsSealed) return SEALED_TEXT_REQUIRED;
  meta.strikeEnd = strikeEnd ? strikeEnd.toISOString() : null;
  if (strikeDetails !== null && strikeDetailsSealed) meta.strikeDetailsSealed = true;
  else delete meta.strikeDetailsSealed;
  const detailEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  const strikeDetailsEnc = strikeDetails === null ? null : await km.wrapDek(detail.dekRef, strikeDetails);
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives
     set strike_date = $2, status = 'strike_scheduled', checkin_enabled = coalesce($3, checkin_enabled), strike_details_enc = $4, detail_meta_enc = $5,
         strike_rescheduled_at = case when status = 'strike_scheduled' then now() else null end
     where id = $1
     returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, strikeDate, checkinEnabled ?? null, strikeDetailsEnc, detailEnc],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

export async function endStrike(client: Queryable, initiativeId: string, km: InitiativeKeyManager): Promise<Initiative | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.strikeEnd = null;
  delete meta.strikeDetailsSealed;
  meta.checkinCode = null;
  meta.checkinStartedAt = null;
  meta.checkinStrikeDate = null;
  const detailEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives
     set status = 'gathering', strike_date = null, strike_details_enc = null,
         strike_rescheduled_at = null,
         checkin_enabled = false, checkin_active = false, detail_meta_enc = $2
     where id = $1
     returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, detailEnc],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

// Strike commitments and pledges of support: one row per member, stored under the member's keyed fingerprint
// rather than their id, with the time of a pledge encrypted. Each can be withdrawn, these functions give
// out only the count, and commitments are cleared when a strike ends.
export async function clearStrikeCommitments(client: Queryable, initiativeId: string): Promise<void> {
  await client.query('delete from strike_commitments where initiative_id = $1', [initiativeId]);
}

export async function commitToStrike(client: Queryable, initiativeId: string, participantId: string, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return;
  await client.query(
    `insert into strike_commitments (initiative_id, member_link, confirmed)
     values ($1, $2, $3)
     on conflict (member_link) do nothing`,
    [initiativeId, seatLink(seat, 'strike'), seat.confirmed],
  );
}

export async function withdrawFromStrike(client: Queryable, participantId: string, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  await client.query('delete from strike_commitments where member_link = $1', [seatLink(seat, 'strike')]);
}

export async function countStrikeCommitments(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    'select count(*) as count from strike_commitments where initiative_id = $1',
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

async function contentDekRefFor(client: Queryable, initiativeId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select content_dek_ref from initiatives where id = $1',
    [initiativeId],
  );
  return rows[0]?.content_dek_ref ?? null;
}

export async function pledgeSupport(
  client: Queryable,
  initiativeId: string,
  participantId: string,
  km: Pick<InitiativeKeyManager, 'wrapDek'> & AnswerKeyManager,
): Promise<void> {
  const dekRef = await contentDekRefFor(client, initiativeId);
  if (!dekRef) return;
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return;
  const pledgedAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  await client.query(
    `insert into authorization_pledges (initiative_id, member_link, confirmed, pledged_at_enc)
     values ($1, $2, $3, $4)
     on conflict (member_link) do nothing`,
    [initiativeId, seatLink(seat, 'pledge'), seat.confirmed, pledgedAtEnc],
  );
}

export async function withdrawPledge(client: Queryable, participantId: string, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  await client.query('delete from authorization_pledges where member_link = $1', [seatLink(seat, 'pledge')]);
}

export async function countPledges(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    'select count(*) as count from authorization_pledges where initiative_id = $1',
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

export const SEALED_TEXT_REQUIRED = 'sealed_text_required' as const;

// Meetings work like strikes, without check-in. A member's reply that they will come is one row under their
// keyed fingerprint, with its time encrypted, and these functions give out only the count.
export async function scheduleMeeting(
  client: Queryable,
  initiativeId: string,
  meetingDate: Date,
  meetingDetails: string | null,
  meetingEnd: Date | null,
  km: InitiativeKeyManager,
  meetingDetailsSealed = false,
): Promise<Initiative | null | typeof SEALED_TEXT_REQUIRED> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  if (meta.meetingDetailsSealed === true && meetingDetails !== null && !meetingDetailsSealed) return SEALED_TEXT_REQUIRED;
  meta.meetingEnd = meetingEnd ? meetingEnd.toISOString() : null;
  if (meetingDetails !== null && meetingDetailsSealed) meta.meetingDetailsSealed = true;
  else delete meta.meetingDetailsSealed;
  const detailEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  const meetingDetailsEnc = meetingDetails === null ? null : await km.wrapDek(detail.dekRef, meetingDetails);
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives set meeting_date = $2, meeting_details_enc = $3, detail_meta_enc = $4 where id = $1 returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, meetingDate, meetingDetailsEnc, detailEnc],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

export async function endMeeting(client: Queryable, initiativeId: string, km: InitiativeKeyManager): Promise<Initiative | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.meetingEnd = null;
  delete meta.meetingDetailsSealed;
  const detailEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  const { rows } = await client.query<InitiativeRow>(
    `update initiatives set meeting_date = null, meeting_details_enc = null, detail_meta_enc = $2 where id = $1 returning ${INITIATIVE_COLUMNS}`,
    [initiativeId, detailEnc],
  );
  const row = rows[0];
  return row ? await toInitiative(row, km, client) : null;
}

export async function commitToMeeting(
  client: Queryable,
  initiativeId: string,
  participantId: string,
  km: Pick<InitiativeKeyManager, 'wrapDek'> & AnswerKeyManager,
): Promise<void> {
  const dekRef = await contentDekRefFor(client, initiativeId);
  if (!dekRef) return;
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return;
  const committedAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  await client.query(
    `insert into meeting_commitments (initiative_id, member_link, confirmed, committed_at_enc) values ($1, $2, $3, $4)
     on conflict (member_link) do nothing`,
    [initiativeId, seatLink(seat, 'meeting'), seat.confirmed, committedAtEnc],
  );
}

export async function withdrawFromMeeting(client: Queryable, participantId: string, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  await client.query('delete from meeting_commitments where member_link = $1', [seatLink(seat, 'meeting')]);
}

export async function countMeetingCommitments(client: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    'select count(*) as count from meeting_commitments where initiative_id = $1',
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function clearMeetingCommitments(client: Queryable, initiativeId: string): Promise<void> {
  await client.query('delete from meeting_commitments where initiative_id = $1', [initiativeId]);
}

// The join blocklist. Each entry holds a keyed one-way hash of a blocked email address, never the address,
// with an optional label and the date, both encrypted with the content key.

export interface BlockedEmailEntry {
  id: string;
  label: string | null;
  labelSealed: boolean;
  createdAt: string | null;
}

export async function addBlockedEmail(
  client: Queryable,
  initiativeId: string,
  emailDigest: string,
  label: string | null,
  km: Pick<InitiativeKeyManager, 'wrapDek'>,
): Promise<void> {
  const dekRef = await contentDekRefFor(client, initiativeId);
  if (!dekRef) return;
  const labelEnc = label === null ? null : await km.wrapDek(dekRef, label);
  const createdAtEnc = await km.wrapDek(dekRef, new Date().toISOString());
  await client.query(
    `insert into initiative_email_blocklist (initiative_id, email_digest, label_enc, created_at_enc) values ($1, $2, $3, $4)
     on conflict (initiative_id, email_digest) do nothing`,
    [initiativeId, emailDigest, labelEnc, createdAtEnc],
  );
}

// Finds labels still stored in plain form, so that an organizer's app can seal them with the organizers'
// room key and store the sealed form in their place.
export async function plainBlocklistLabels(
  client: Queryable,
  initiativeId: string,
  km: Pick<InitiativeKeyManager, 'unwrapDek'>,
  opts: { lock?: boolean } = {},
): Promise<Array<{ id: string; label: string; createdAt: string | null }>> {
  const { rows } = await client.query<{ id: string; label_enc: Buffer; created_at_enc: Buffer | null; content_dek_ref: string }>(
    `select b.id, b.label_enc, b.created_at_enc, i.content_dek_ref
       from initiative_email_blocklist b join initiatives i on i.id = b.initiative_id
      where b.initiative_id = $1 and b.label_enc is not null
      order by b.id${opts.lock ? ' for update of b' : ''}`,
    [initiativeId],
  );
  const sealedForm = new RegExp(SEALED_TEXT);
  const out: Array<{ id: string; label: string; createdAt: string | null }> = [];
  for (const r of rows) {
    let label: string;
    try {
      label = await km.unwrapDek(r.content_dek_ref, r.label_enc);
    } catch {
      continue;
    }
    if (label.trim() === '' || sealedForm.test(label)) continue;
    let createdAt: string | null = null;
    try {
      createdAt = r.created_at_enc ? await km.unwrapDek(r.content_dek_ref, r.created_at_enc) : null;
    } catch {
      createdAt = null;
    }
    out.push({ id: r.id, label, createdAt });
  }
  return out;
}

export async function sealBlocklistLabel(
  client: Queryable,
  initiativeId: string,
  entryId: string,
  sealed: string,
  km: Pick<InitiativeKeyManager, 'wrapDek'>,
): Promise<void> {
  const dekRef = await contentDekRefFor(client, initiativeId);
  if (!dekRef) return;
  await client.query('update initiative_email_blocklist set label_enc = $3 where id = $2 and initiative_id = $1', [
    initiativeId,
    entryId,
    await km.wrapDek(dekRef, sealed),
  ]);
}

export async function removeBlockedEmail(client: Queryable, initiativeId: string, entryId: string): Promise<boolean> {
  const result = await client.query('delete from initiative_email_blocklist where id = $1 and initiative_id = $2', [
    entryId,
    initiativeId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

// The list the organizers see: each entry's label and date, never the hash.
export async function listBlockedEmails(
  client: Queryable,
  initiativeId: string,
  km: Pick<InitiativeKeyManager, 'unwrapDek'>,
  page?: { limit: number; offset: number },
): Promise<BlockedEmailEntry[]> {
  const { rows } = await client.query<{ id: string; label_enc: Buffer | null; created_at_enc: Buffer | null; content_dek_ref: string }>(
    `select b.id, b.label_enc, b.created_at_enc, i.content_dek_ref
     from initiative_email_blocklist b join initiatives i on i.id = b.initiative_id
     where b.initiative_id = $1 order by b.id
     ${page ? 'limit $2 offset $3' : ''}`,
    page ? [initiativeId, page.limit, page.offset] : [initiativeId],
  );
  const dec = async (enc: Buffer | null, dekRef: string): Promise<string | null> => {
    if (!enc) return null;
    try {
      return await km.unwrapDek(dekRef, enc);
    } catch {
      return null;
    }
  };
  const sealedForm = new RegExp(SEALED_TEXT);
  return Promise.all(
    rows.map(async (row) => {
      const label = await dec(row.label_enc, row.content_dek_ref);
      return {
        id: row.id,
        label,
        labelSealed: label !== null && sealedForm.test(label),
        createdAt: await dec(row.created_at_enc, row.content_dek_ref),
      };
    }),
  );
}

export async function isEmailBlocked(client: Queryable, initiativeId: string, emailDigest: string): Promise<boolean> {
  const { rows } = await client.query(
    'select 1 from initiative_email_blocklist where initiative_id = $1 and email_digest = $2 limit 1',
    [initiativeId, emailDigest],
  );
  return rows.length > 0;
}

export interface JoiningSettingsPatch {
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  postingConfirmedOnly?: boolean;
}

// The main organizer's joining settings: whether the invite code alone lets someone join, a pause on that,
// and whether only confirmed members may post. They are kept in the encrypted settings.
export async function updateJoiningSettings(
  client: Queryable,
  initiativeId: string,
  patch: JoiningSettingsPatch,
  km: InitiativeKeyManager,
): Promise<{ before: Initiative; after: Initiative } | null> {
  const before = await findInitiativeById(client, initiativeId, km);
  const detail = await loadDetail(client, initiativeId);
  if (!before || !detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  if (patch.codeIsEnough !== undefined) meta.codeIsEnough = patch.codeIsEnough;
  if (patch.codeJoinPaused !== undefined) meta.codeJoinPaused = patch.codeJoinPaused;
  if (patch.postingConfirmedOnly !== undefined) meta.postingConfirmedOnly = patch.postingConfirmedOnly;
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
  const after = await findInitiativeById(client, initiativeId, km);
  return after ? { before, after } : null;
}

// Gives the group a new second part of its invite code, kept in the encrypted settings. The one before it is
// not kept.
export async function changeInviteEnding(client: Queryable, initiativeId: string, km: InitiativeKeyManager): Promise<string | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc);
  meta.inviteEnding = generateInviteEnding(meta.inviteEnding ?? null);
  const metaEnc = await km.wrapDek(detail.dekRef, JSON.stringify(meta));
  await client.query('update initiatives set detail_meta_enc = $2 where id = $1', [initiativeId, metaEnc]);
  return meta.inviteEnding;
}

export async function readInviteEnding(
  client: Queryable,
  initiativeId: string,
  km: Pick<NotificationWorkerKeyManager, 'unwrapDek'>,
): Promise<string | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  return (await decodeInitiativeDetailMetaStrict(km, detail.dekRef, detail.metaEnc)).inviteEnding ?? null;
}

export async function readJoiningSettings(
  client: Queryable,
  initiativeId: string,
  km: Pick<NotificationWorkerKeyManager, 'unwrapDek'>,
): Promise<{ verificationMethod: VerificationMethod; codeIsEnough: boolean; codeJoinPaused: boolean; postingConfirmedOnly: boolean } | null> {
  const detail = await loadDetail(client, initiativeId);
  if (!detail) return null;
  const meta = await decodeInitiativeDetailMeta(km, detail.dekRef, detail.metaEnc);
  const verificationMethod = meta.verificationMethod ?? 'email_code';
  return {
    verificationMethod,
    codeIsEnough: codeIsEnoughFor(verificationMethod, meta.codeIsEnough),
    codeJoinPaused: meta.codeJoinPaused === true,
    postingConfirmedOnly: meta.postingConfirmedOnly === true,
  };
}
