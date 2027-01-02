// Builds the Data tab: the list of what the app stores about a group, made for each viewer. Each field
// says whether it is stored, whether anyone may read it, and whether this viewer may. A value this viewer
// may not see is not sent, only a placeholder.

import { eventPlace, recordWords, sealedAuthor, shiftPlace } from '../posts/sealedText.js';
import type { PostAudience, PostLabel } from '../posts/repository.js';
import { countingCutoff, isLadderLevel, shownLevel, totalsAsOf, type LadderLevel, type OrganizingMeta } from '../noShortcuts/common.js';
import { readInitiativeAreaSettings, readInitiativeAreas, type InitiativeArea } from './repository.js';
import { countTest, readMajorityTest } from '../noShortcuts/majorityTest.js';
import { agreedPostIdsOf, answerLink, answerLinkKey, answerSeat, seatLink, shiftIdsOf, teamThreadLink, teamThreadOwners } from '../participants/answerLink.js';
import { readMarkerState, type MarkerKey, type MarkerState } from '../participants/readMarkers.js';
import { PLAIN_PASSWORD_HASH } from '../auth/passwordAtRest.js';
import { resolvedRoomAnswers } from '../posts/roomMeetings.js';
import { countVerifiedAnswers, isTestEvent, ownVerifiedAnswers, readVerifiedEvents, type VerifiedEventKind, type VerifiedTimedEvent } from '../verified/repository.js';
import { memberDigest, trustKey } from '../noShortcuts/trust.js';
import type { Pool } from 'pg';
import { listBlockedEmails, type Initiative } from './repository.js';
import { bookmarksForViewer, ownBookmarkLinks } from '../posts/bookmarks.js';
import { indexedBookmarkPosts, ownBookmarkedPosts } from '../posts/ownBookmarkIndex.js';
import { REFRESH_IDLE_TIMEOUT_MS } from '../auth/session.js';
import { DEFAULT_AVATAR } from '../avatars.js';
import { UNDECRYPTABLE_USERNAME } from '../participants/username.js';
import { countPushSubscriptions } from '../push/repository.js';
import { filerLinks, listOwnReports, decodeReportMeta, type OwnReport, type ReportReason } from '../reports/repository.js';
import { listPostDeletions } from '../posts/deletionMarkers.js';
import { ownThreadLinks } from '../support/repository.js';
import { hasVisiblePost } from '../posts/visibility.js';
import { invCopy, type Copy } from './dataCopy.js';
import { hasLiveRecoveryRequest } from '../auth/recoveryRequests.js';
import { displayNameForParticipant, findLiveReissue } from '../auth/organizerKeyReissue.js';
import { findLiveHandoverOffer } from '../auth/organizerHandover.js';
import { pendingReturnStillLive } from '../auth/organizerReturn.js';
import { resolveLocale } from '../i18n/locale.js';
import { parseDisplaySettings, type DisplaySettings } from '../participants/displaySettings.js';
import { currentEpoch, epochStartMs, oldestKeptWeek } from '../vouch/epoch.js';
import { countParticipation } from '../participation/repository.js';
import { parseTeamCanWrite } from '../teamKeys/canWrite.js';
import {
  answerFromRow,
  averageScore,
  tallyPolls,
  totalsFrom,
  withOwnAnswer,
  type FrozenPollResult,
  type PollAnswers,
} from '../posts/pollAnswers.js';

export const REDACTED = '******';
interface AcceptanceMeta {
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  termsSha256?: string | null;
  termsLanguage?: string | null;
  priorAcceptances?: Array<{
    version: string | null;
    acceptedAt: string | null;
    sha256?: string | null;
    language?: string | null;
  }>;
}

function acceptanceLine(
  version: string | null | undefined,
  acceptedAt: string | null | undefined,
  sha256: string | null | undefined,
  language: string | null | undefined,
  fmt: (iso: string | null | undefined) => string,
): string {
  const when = acceptedAt ? ` on ${fmt(acceptedAt)}` : '';
  const text = sha256 ? `, text ${sha256}` : '';
  const lang = language ? ` [${language}]` : '';
  return `${version}${when}${text}${lang}`;
}

function acceptanceHistory(
  meta: AcceptanceMeta,
  fmt: (iso: string | null | undefined) => string,
): string | null {
  const prior = (meta.priorAcceptances ?? []).filter((a) => a.version);
  if (prior.length === 0) return null;
  return prior.map((a) => acceptanceLine(a.version, a.acceptedAt, a.sha256, a.language, fmt)).join('; ');
}

const NOT_STORED = '—';

export const DATA_PAGE_SIZE = 25;
export const DATA_MAX_PAGE_SIZE = 200;

// A field also says which of the group's two keys encrypts it or made its one-way fingerprint, whether it
// was sealed end to end on a member's device, and, for a sealed value this viewer may read, what their app
// needs to open it there.
export interface DataField {
  label: Copy;
  value: Copy;
  present: boolean;
  accessibleToAnyone: boolean;
  accessibleToYou: boolean;
  note?: Copy;
  deletedOnLeave?: boolean;
  encKey?: 1 | 2;
  sealed?: true;
  fingerprintKey?: 1;
  opens?: SealedOpening;
}

export type SealedOpening =
  | {
      form: 'text';
      sealed: string;
      purpose: string;
      channel: 'all' | 'leads' | 'verified';
      binding?: { author: string; parent: string | null; place: string; history?: string };
      frankingTag?: string;
      parentFrom?: SealedOpening;
    }
  | { form: 'list'; items: SealedOpening[] }
  | { form: 'within'; text: string; part: SealedOpening }
  | { form: 'copy'; key: string; params: Record<string, string | number>; sealedParams: Record<string, SealedOpening> }
  | { form: 'parts'; parts: Array<{ text: string } | SealedOpening> }
  | { form: 'name'; handle: string; sealed: string; hash: string }
  | {
      form: 'suggestion'; sealed: string; handle: string; authorKey: string; channel: 'all' | 'verified'; document: SealedOpening;
      history?: string;
      frankingTags?: { proposal: string; base?: string; note?: string };
    }
  | { form: 'own-bookmark'; sealed: string; postId: string; channel: 'all' | 'leads' | 'verified' }
  | { form: 'post-label'; sealed: string; author: string; parent: string | null }
  | {
      form: 'team'; sealed: string; thread: string; author: string; purpose?: 'meeting-details';
      side?: 'team';
      at?: string;
      history?: string;
      frankingTag?: string;
    };

function openable(field: DataField, opens: SealedOpening): DataField {
  return { ...field, opens };
}
const channelOf = (audience: PostAudience | undefined): 'all' | 'leads' | 'verified' =>
  audience === 'leads' ? 'leads' : audience === 'verified' ? 'verified' : 'all';

export interface DataRecord {
  title?: Copy;
  fields: DataField[];
  deletedOnLeave?: boolean;
  action?: { kind: 'withdraw_trust'; handle: string };
}

export interface DataCategory {
  key: string;
  title: Copy;
  description: Copy;
  records: DataRecord[];
  note?: Copy;
  pagination?: { hasMore: boolean; cursor: string | null };
}

export interface DataInventory {
  legend: Copy;
  columns: { present: Copy; accessibleToAnyone: Copy; accessibleToYou: Copy };
  categories: DataCategory[];
}

export interface InventoryViewer {
  role: 'organizer' | 'participant';
  subjectId: string;
  participantId: string | null;
  isLead: boolean;
  verifiedChat: 'reader' | 'outside';
  totalsWindowMs?: number;
  professionalOrganizers?: boolean;
}

export interface CategoryPage {
  records: DataRecord[];
  hasMore: boolean;
  cursor: string | null;
}

// The four answers a field can give: shown to you; stored and readable by someone else but not you; stored
// in a form nobody can read back, such as a one-way hash; or not stored at all.
function visible(label: Copy, value: Copy, note?: Copy): DataField {
  return { label, value, present: true, accessibleToAnyone: true, accessibleToYou: true, note };
}
function hiddenFromYou(label: Copy, note?: Copy): DataField {
  return { label, value: REDACTED, present: true, accessibleToAnyone: true, accessibleToYou: false, note };
}
function oneWay(label: Copy, note?: Copy): DataField {
  return { label, value: REDACTED, present: true, accessibleToAnyone: false, accessibleToYou: false, note };
}
function keyedOneWay(label: Copy, note?: Copy): DataField {
  return { ...oneWay(label, note), fingerprintKey: 1 };
}
function notStored(label: Copy, note?: Copy): DataField {
  return { label, value: NOT_STORED, present: false, accessibleToAnyone: false, accessibleToYou: false, note };
}
function enc(field: DataField, key: 1 | 2): DataField {
  return { ...field, encKey: key };
}
function encIfPresent(field: DataField, key: 1 | 2): DataField {
  return field.present ? enc(field, key) : field;
}

function notifyLanguageValue(raw: string | null): Copy {
  return resolveLocale(raw) === 'es' ? 'data.inv.fieldValue.spanish' : 'data.inv.fieldValue.english';
}

function dateField(label: Copy, d: Date | null | undefined, note?: Copy): DataField {
  return d ? visible(label, d.toISOString(), note) : notStored(label, note);
}

const READ_NOTE: Copy = 'data.inv.fieldNote.kept-so-the-new-message-badges-do-not-return';
const REFS_NOTE: Copy = 'data.inv.fieldNote.kept-so-the-references-note-stays-dismissed';
const OTHERS_READ_NOTE: Copy = 'data.inv.fieldNote.when-someone-else-last-read-a-chat-is-theirs';
const OTHERS_REFS_NOTE: Copy = 'data.inv.fieldNote.when-someone-else-cleared-their-note-is-theirs';
function ownMarkerField(label: Copy, state: MarkerState | null, key: MarkerKey, note: Copy): DataField {
  const at = state?.markers[key] ?? null;
  return encIfPresent(dateField(label, at === null ? null : new Date(Date.parse(at)), note), 1);
}
function othersMarkerField(label: Copy, note: Copy): DataField {
  return enc(hiddenFromYou(label, note), 1);
}
interface GroupSealed {
  passwords: boolean;
  secondHalves: boolean;
}
async function groupSealed(db: Pool, initiativeId: string): Promise<GroupSealed> {
  const { rows } = await db.query<{ passwords: boolean; second_halves: boolean }>(
    `select not exists (select 1 from participants where initiative_id = $1 and ${PLAIN_PASSWORD_HASH('password_hash')}) as passwords,
            exists (select 1 from member_second_keys where initiative_id = $1) as second_halves`,
    [initiativeId],
  );
  return { passwords: rows[0]?.passwords ?? false, secondHalves: rows[0]?.second_halves ?? false };
}
function passwordField(label: Copy, note: Copy, sealed: boolean): DataField {
  const field = oneWay(label, note);
  return sealed ? enc(field, 1) : field;
}

function ownTeamReadFields(reads: { count: number; last: Date | null }): DataField[] {
  const note: Copy = 'data.inv.fieldNote.one-date-for-each-members-conversation-the-last-time';
  return [
    reads.count > 0
      ? visible('data.inv.field.opened-members-conversations-with-the-team', String(reads.count), note)
      : notStored('data.inv.field.opened-members-conversations-with-the-team', note),
    dateField('data.inv.field.last-opened-a-members-conversation-with-the-team', reads.last, note),
  ];
}
async function ownTeamThreadReads(db: Pool, leadId: string | null): Promise<{ count: number; last: Date | null }> {
  if (leadId === null) return { count: 0, last: null };
  const { rows } = await db.query<{ n: number; last: Date | null }>(
    'select count(*)::int as n, max(read_at) as last from team_thread_reads where lead_id = $1',
    [leadId],
  );
  return { count: rows[0]?.n ?? 0, last: rows[0]?.last ?? null };
}
function othersTeamReadFields(): DataField[] {
  return [
    hiddenFromYou('data.inv.field.opened-members-conversations-with-the-team', 'data.inv.fieldNote.when-someone-else-last-read-a-chat-is-theirs'),
    hiddenFromYou('data.inv.field.last-opened-a-members-conversation-with-the-team', 'data.inv.fieldNote.when-someone-else-last-read-a-chat-is-theirs'),
  ];
}
function valueField(label: Copy, value: string | null | undefined, note?: Copy): DataField {
  return value == null ? notStored(label, note) : visible(label, value, note);
}

function fmt(d: Date | null | undefined): string {
  return d ? d.toISOString() : NOT_STORED;
}
function yesNo(b: boolean): string {
  return b ? 'Yes' : 'No';
}
async function countRows(db: Pool, sql: string, params: unknown[]): Promise<number> {
  const { rows } = await db.query<{ count: string }>(sql, params);
  return Number(rows[0]?.count ?? 0);
}

function encOffset(nextOffset: number): string {
  return `o:${nextOffset}`;
}
function decOffset(cursor: string | null): number {
  const m = cursor ? /^o:(\d+)$/.exec(cursor) : null;
  return m ? Number(m[1]) : 0;
}
function encKeyset(c: { createdAt: string; id: string }): string {
  return `k:${c.createdAt}|${c.id}`;
}
function decKeyset(cursor: string | null): { createdAt: Date; id: string } | undefined {
  const m = cursor ? /^k:([^|]+)\|(.+)$/.exec(cursor) : null;
  return m && m[1] && m[2] ? { createdAt: new Date(m[1]), id: m[2] } : undefined;
}

const BUCKET_LABEL: Record<string, string> = {
  today: 'data.inv.fieldValue.joined-today',
  this_week: 'data.inv.fieldValue.joined-this-week',
  this_month: 'data.inv.fieldValue.joined-this-month',
  earlier: 'data.inv.fieldValue.joined-earlier',
};

export type ContentDecryptor = {
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
};
type DecryptContent = (buf: Buffer) => Promise<string>;

async function decryptAvatar(decryptContent: DecryptContent, enc: Buffer | null): Promise<string> {
  if (!enc) return DEFAULT_AVATAR;
  try {
    return await decryptContent(enc);
  } catch {
    return DEFAULT_AVATAR;
  }
}

async function decryptName(decryptContent: DecryptContent, enc: Buffer | null): Promise<string | null> {
  if (!enc) return null;
  try {
    return await decryptContent(enc);
  } catch {
    return UNDECRYPTABLE_USERNAME;
  }
}

// Assembles the tab for one viewer, section by section: the group, its members, the feed, what is attached
// to posts, shared work, the keys, the organizer seat, the viewer's own sessions and device, and what is
// held about no one.
export async function buildDataInventory(
  db: Pool,
  initiative: Initiative,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  km: ContentDecryptor,
): Promise<DataInventory> {
  const isOrganizer = viewer.role === 'organizer';
  const decryptContent: DecryptContent = (buf) => km.unwrapDek(initiative.contentDekRef, buf);
  const categories: (DataCategory | null)[] = [
    await buildInitiativeCategory(db, initiative, isOrganizer, viewer.isLead, decryptContent, viewer.verifiedChat === 'reader'),
    await buildParticipantsCategory(db, initiative.id, viewer, decryptContent, initiative.verificationMethod, km),
    await buildBlocklistCategory(db, initiative.id, initiative.verificationMethod, isOrganizer, km),
    await buildPostsCategory(db, initiative.id, initiative.organizerUsername, viewer, mediaUploadsEnabled, decryptContent, km),
    await buildRoomCategory(db, initiative.id, initiative.organizerUsername, viewer, mediaUploadsEnabled, decryptContent, km),
    await buildVerifiedCategory(db, initiative.id, initiative.organizerUsername, viewer, mediaUploadsEnabled, decryptContent, km),
    await buildTeamThreadCategory(db, initiative.id, viewer, decryptContent, km),
    await buildPollVotesCategory(db, initiative.id, viewer, decryptContent, km),
    await buildAgreementsCategory(db, initiative.id, viewer, decryptContent, km),
    await buildBookmarksCategory(db, initiative.id, viewer, km),
    await buildDeletionMarkersCategory(db, initiative.id, viewer, km),
    await buildPhotosCategory(db, initiative.id, viewer, mediaUploadsEnabled, decryptContent),
    await buildFilesCategory(db, initiative.id, viewer, mediaUploadsEnabled, decryptContent),
    await buildDocumentsCategory(db, initiative.id, viewer, decryptContent),
    await buildCommitmentsCategory(db, initiative.id, viewer, decryptContent, km),
    await buildTrustCategory(db, initiative.id, initiative.contentDekRef, viewer, km),
    await buildGroupKeyCategory(db, initiative.id, viewer),
    await buildRoomKeyCategory(db, initiative.id, viewer),
    await buildVerifiedKeyCategory(db, initiative.id, viewer, decryptContent),
    await buildTeamKeyCategory(db, initiative.id),
    await buildKeyReissueCategory(db, initiative.id, viewer, km),
    await buildHandoverOfferCategory(db, initiative.id, viewer, km),
    await buildReturnRequestsCategory(db, initiative.id, viewer, km),
    await buildSessionsCategory(db, initiative.id, viewer),
    await buildPushCategory(db, initiative.id, viewer),
    buildDeviceStorageCategory(),
    await buildSupportCategory(db, initiative.id, viewer, decryptContent, km),
    await buildReportsCategory(db, initiative.id, viewer, decryptContent, km),
    buildLogsCategory(),
    buildEphemeralCategory(),
    buildPlatformTotalsCategory(),
    buildLegalCategory(),
  ];

  const inventory = {
    legend: {
      key: 'data.inv.legend',
      params: { redacted: REDACTED, notStored: NOT_STORED },
    },
    columns: {
      present: 'data.inv.columns.present',
      accessibleToAnyone: 'data.inv.columns.accessibleToAnyone',
      accessibleToYou: 'data.inv.columns.accessibleToYou',
    },
    categories: categories.filter((c): c is DataCategory => c !== null),
  };
  return withSealedMarks(inventory);
}

// Rows holding values sealed end to end are marked in one place, over everything the tab sends, from the
// notes and labels listed here, so no section can leave such a row unmarked.
export const ON_DEVICE_NOTES = ['data.inv.fieldNote.written-before-sealing-sealed-later-on-your-device-to-your-own-key'] as const;

export const SEALED_NOTES: ReadonlySet<string> = new Set([
  'data.inv.fieldNote.each-members-display-name-sealed-on-their-phone-with',
  'data.inv.fieldNote.each-members-display-name-sealed-to-their-own-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-rooms-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-with-the-verified-chats-key',
  'data.inv.fieldNote.sealed-on-the-writers-device-for-you-and-the-team',
  'data.inv.fieldNote.sealed-on-the-writers-device-for-the-member-and-the-team',
  'data.inv.fieldNote.your-display-name-sealed-on-your-phone-with-the',
  'data.inv.fieldNote.your-display-name-sealed-on-your-phone-to-your',
  'data.inv.fieldNote.sealed-on-the-writers-device-together-with-its-note',
  'data.inv.fieldNote.sealed-on-your-device-to-your-own-key-so',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-groups-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-rooms-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-verified-chats-key',
  'data.inv.fieldNote.written-before-sealing-sealed-later-for-you-and-the-team',
  'data.inv.fieldNote.written-before-sealing-sealed-later-for-the-member-and-the-team',
  'data.inv.fieldNote.written-before-sealing-sealed-later-together-with-its-note',
]);
export const SEALED_KEY_LABELS: ReadonlySet<string> = new Set([
  'data.inv.field.invite-words',
  'data.inv.field.your-copy-of-the-group-key',
  'data.inv.field.copies-handed-to-you',
  'data.inv.field.other-members-copies',
  'data.inv.field.your-apps-record-of-each-members-key',
  'data.inv.field.other-members-records-of-keys',
  'data.inv.field.your-copy-of-the-room-key',
  'data.inv.field.a-copy-of-the-room-key-left-for-you',
  'data.inv.field.other-leads-copies-of-the-room-key',
  'data.inv.field.your-copy-of-the-verified-chats-key',
  'data.inv.field.a-copy-of-the-verified-chats-key-left-for-you',
  'data.inv.field.other-copies-of-the-verified-chats-key',
  'data.inv.field.the-organizing-teams-private-keys',
]);
export const SEALED_WHEN_STORED_NOTES: ReadonlySet<string> = new Set([
  'data.inv.fieldNote.kept-only-sealed-their-app-seals-their-display-name',
]);
const isSealed = (f: DataField): boolean =>
  (f.encKey === 1 && SEALED_NOTES.has(noteKey(f.note) ?? '')) ||
  (f.present && f.encKey === 1 && SEALED_WHEN_STORED_NOTES.has(noteKey(f.note) ?? '')) ||
  (f.present && SEALED_KEY_LABELS.has(noteKey(f.label) ?? ''));
const noteKey = (note: Copy | undefined): string | null =>
  typeof note === 'string' ? note : note && typeof note === 'object' && 'key' in note ? String(note.key) : null;
function markSealed(records: DataRecord[]): DataRecord[] {
  return records.map((r) => ({
    ...r,
    fields: r.fields.map((f) => (isSealed(f) ? { ...f, sealed: true as const } : f)),
  }));
}
export function withSealedMarks(inventory: DataInventory): DataInventory {
  return { ...inventory, categories: inventory.categories.map((c) => ({ ...c, records: markSealed(c.records) })) };
}

// Later pages of a list section. Each page follows the same per-viewer rules as the first, and the
// organizers' room, the Verified chat and the deletion markers page only for viewers who may read them.
export async function getCategoryPage(
  db: Pool,
  initiative: Initiative,
  viewer: InventoryViewer,
  key: string,
  opts: { limit: number; cursor: string | null },
  mediaUploadsEnabled: boolean,
  km: ContentDecryptor,
): Promise<CategoryPage | null> {
  const page = await categoryPage(db, initiative, viewer, key, opts, mediaUploadsEnabled, km);
  return page ? { ...page, records: markSealed(page.records) } : page;
}

async function categoryPage(
  db: Pool,
  initiative: Initiative,
  viewer: InventoryViewer,
  key: string,
  opts: { limit: number; cursor: string | null },
  mediaUploadsEnabled: boolean,
  km: ContentDecryptor,
): Promise<CategoryPage | null> {
  const decryptContent: DecryptContent = (buf) => km.unwrapDek(initiative.contentDekRef, buf);
  switch (key) {
    case 'posts':
      return pagePosts(db, initiative.id, initiative.organizerUsername, viewer, opts, mediaUploadsEnabled, decryptContent, 'all', km);
    case 'room':
      return viewer.isLead
        ? pagePosts(db, initiative.id, initiative.organizerUsername, viewer, opts, mediaUploadsEnabled, decryptContent, 'leads', km)
        : null;
    case 'verified':
      return viewer.verifiedChat === 'reader'
        ? pagePosts(db, initiative.id, initiative.organizerUsername, viewer, opts, mediaUploadsEnabled, decryptContent, 'verified', km)
        : null;
    case 'participants':
      return pageParticipants(db, initiative.id, viewer, opts, decryptContent, initiative.verificationMethod, km);
    case 'poll_votes':
      return pagePollVotes(db, initiative.id, viewer, opts, decryptContent, km);
    case 'agreements':
      return pageAgreements(db, initiative.id, viewer, opts, decryptContent, km);
    case 'photos':
      return pagePhotos(db, initiative.id, viewer, opts, decryptContent);
    case 'files':
      return pageFiles(db, initiative.id, viewer, opts, decryptContent);
    case 'support':
      return pageSupport(db, initiative.id, viewer, opts, decryptContent, km);
    case 'bookmarks':
      return pageBookmarks(db, initiative.id, viewer, opts, km);
    case 'blocklist':
      return pageBlocklist(db, initiative.id, viewer, opts, km);
    case 'reports':
      return pageReports(db, initiative.id, viewer, opts, decryptContent, km);
    case 'documents':
      return pageDocuments(db, initiative.id, viewer, opts, decryptContent);
    case 'team_thread':
      return pageTeamThread(db, initiative.id, viewer, opts, decryptContent, km);
    case 'post_deletions':
      return viewer.role === 'organizer' ? pagePostDeletions(db, initiative.id, opts, km) : null;
    case 'organizer_returns':
      return pageReturnRequests(db, initiative.id, viewer, opts, km);
    default:
      return null;
  }
}

async function strikeShiftRows(
  db: Pool,
  initiativeId: string,
  scope: 'group' | 'verified',
  decryptContent: DecryptContent,
): Promise<Array<{ id: string } & StoredShift>> {
  const { rows } = await db.query<{ id: string; shift_enc: Buffer }>(
    'select id, shift_enc from strike_shifts where initiative_id = $1 and scope = $2',
    [initiativeId, scope],
  );
  const out: Array<{ id: string } & StoredShift> = [];
  for (const r of rows) {
    try {
      out.push({ id: r.id, ...storedShift(await decryptContent(r.shift_enc)) });
    } catch {
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

type StoredShift = { startsAt: string; endsAt: string; note: string | null; noteSealed?: true };
function storedShift(raw: string): StoredShift {
  const d = JSON.parse(raw) as { startsAt: string; endsAt: string; note?: string | null; noteSealed?: unknown };
  const note = d.note ?? null;
  return { startsAt: d.startsAt, endsAt: d.endsAt, note, ...(note !== null && d.noteSealed === true ? { noteSealed: true as const } : {}) };
}

function shiftValue(s: StoredShift): Copy {
  if (s.note && s.noteSealed) return { key: 'data.inv.fieldValue.strike-shift-with-sealed-note', params: { start: s.startsAt, end: s.endsAt } };
  return s.note
    ? { key: 'data.inv.fieldValue.strike-shift-with-note', params: { start: s.startsAt, end: s.endsAt, note: s.note } }
    : { key: 'data.inv.fieldValue.strike-shift', params: { start: s.startsAt, end: s.endsAt } };
}

function shiftField(label: Copy, s: StoredShift, channel: 'all' | 'verified' = 'all', opens = true): DataField {
  const field = enc(visible(label, shiftValue(s)), 1);
  return s.note && s.noteSealed && opens
    ? openable(field, {
        form: 'copy', key: 'data.inv.fieldValue.strike-shift-with-note', params: { start: s.startsAt, end: s.endsAt },
        sealedParams: { note: { form: 'text', sealed: s.note, purpose: 'shift-note', channel, binding: { author: '', parent: '', place: shiftPlace(s.startsAt, s.endsAt) } } },
      })
    : field;
}

async function strikeShiftFields(db: Pool, initiativeId: string, scope: 'group' | 'verified', decryptContent: DecryptContent): Promise<DataField[]> {
  return (await strikeShiftRows(db, initiativeId, scope, decryptContent)).map((s) => shiftField('data.inv.field.strike-shifts', s, scope === 'verified' ? 'verified' : 'all'));
}

// A member's own shift sign-ups and when they signed up. Everyone else's are listed as stored, and not
// shown.
async function ownShiftFields(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataField[]> {
  const fields: DataField[] = [];
  const participantId = viewer.participantId;
  if (participantId) {
    const seat = await answerSeat(db, km, participantId);
    const links = seat ? (await shiftIdsOf(db, initiativeId)).map((shiftId) => seatLink(seat, 'shift', shiftId)) : [];
    const { rows } = await db.query<{ signed_up_at: Date; shift_enc: Buffer; scope: 'group' | 'verified' }>(
      `select g.signed_up_at, s.shift_enc, s.scope from strike_shift_signups g join strike_shifts s on s.id = g.shift_id
        where s.initiative_id = $1 and g.member_link = any($2::text[]) order by g.signed_up_at`,
      [initiativeId, links],
    );
    for (const r of rows) {
      let shift: StoredShift | null = null;
      try {
        shift = storedShift(await decryptContent(r.shift_enc));
      } catch {
        shift = null;
      }
      const channel = r.scope === 'verified' ? 'verified' : 'all';
      if (shift) fields.push({ ...shiftField('data.inv.field.your-strike-shifts', shift, channel, readsChannelNow(viewer, channel)), deletedOnLeave: true });
      fields.push({ ...dateField('data.inv.field.when-you-signed-up-for-a-shift', r.signed_up_at), deletedOnLeave: true });
    }
  }
  fields.push(keyedOneWay('data.inv.field.who-signed-up-for-which-shift', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'));
  return fields;
}

// The second part of a changed invite code: the organizers see it, and everyone else sees that it is there
// and withheld from them.
function inviteEndingField(initiative: Initiative, isLead: boolean): DataField {
  const label = 'data.inv.field.second-part-of-the-invite-code';
  if (initiative.inviteEnding === null) return notStored(label, 'data.inv.fieldNote.the-invite-code-has-not-been-changed');
  const note = 'data.inv.fieldNote.added-when-the-organizer-changes-the-invite-code';
  return enc(isLead ? visible(label, initiative.inviteEnding, note) : hiddenFromYou(label, note), 1);
}

// The group's own record: invite code, title, description, domain, status, settings, events and their
// details, and counts of any copyright takedowns. Only the organizers see the check-in code and the second
// part of a changed invite code, and only the main organizer a bound Microsoft tenant.
async function buildInitiativeCategory(
  db: Pool,
  initiative: Initiative,
  isOrganizer: boolean,
  isLead: boolean,
  decryptContent: DecryptContent,
  readsVerified: boolean,
): Promise<DataCategory> {
  const strikeDetails = initiative.strikeDetailsEnc ? await decryptContent(initiative.strikeDetailsEnc) : null;
  const meetingDetails = initiative.meetingDetailsEnc ? await decryptContent(initiative.meetingDetailsEnc) : null;
  const detailsField = (label: Copy, value: string | null, sealed: boolean, purpose: 'strike-details' | 'meeting-details'): DataField =>
    sealed && value !== null
      ? openable(enc(hiddenFromYou(label, 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key'), 1), {
          form: 'text', sealed: value, purpose, channel: 'all',
          binding: { author: '', parent: '', place: purpose === 'strike-details' ? eventPlace('strike', initiative.strikeDate) : eventPlace('meeting', initiative.meetingDate) },
        })
      : encIfPresent(valueField(label, value), 1);
  const participationEntries = await countParticipation(db, initiative.id, readsVerified);
  const fields: DataField[] = [
    visible('data.inv.field.invite-code', initiative.id),
    inviteEndingField(initiative, isLead),
    enc(visible('data.inv.field.title', initiative.title), 1),
    initiative.description != null
      ? initiative.descriptionSealed
        ? openable(enc(hiddenFromYou('data.inv.field.description', sealedNote('all')), 1), { form: 'text', sealed: initiative.description, purpose: 'initiative-description', channel: 'all' })
        : enc(visible('data.inv.field.description', initiative.description), 1)
      : notStored('data.inv.field.description', 'data.inv.fieldNote.not-set-the-organizer-has-not-written-a'),
    initiative.verificationMethod === 'in_person'
      ? notStored('data.inv.field.employer-domain')
      : enc(visible('data.inv.field.employer-domain', initiative.domain), 1),
    enc(visible('data.inv.field.verification-method', initiative.verificationMethod), 1),
    visible('data.inv.field.status', initiative.status),
    // Paused posting is one yes or no, without saying whether a freeze or a legal hold caused it. Legal
    // holds are not otherwise listed in this record.
    visible('data.inv.field.posting-frozen',
      yesNo(initiative.frozen || initiative.legalHold),
      initiative.frozen || initiative.legalHold
        ? 'data.inv.fieldNote.a-platform-moderator-has-frozen-posting-for': undefined,
    ),
    initiative.pauseReference
      ? visible('data.inv.field.pause-reference', initiative.pauseReference, 'data.inv.fieldNote.the-reference-on-the-paused-posting-banner')
      : notStored('data.inv.field.pause-reference', 'data.inv.fieldNote.held-only-while-posting-is-paused'),
    visible('data.inv.field.close-requested',
      initiative.closeRequestedAt ? initiative.closeRequestedAt.toISOString() : 'data.inv.fieldValue.no',
      initiative.closeRequestedAt
        ? 'data.inv.fieldNote.the-organizer-has-asked-to-close-this': undefined,
    ),
    initiative.historySealedAt
      ? visible('data.inv.field.when-the-groups-history-was-sealed', initiative.historySealedAt.toISOString(), 'data.inv.fieldNote.set-when-an-app-of-the-organizing-team')
      : notStored('data.inv.field.when-the-groups-history-was-sealed', 'data.inv.fieldNote.set-when-an-app-of-the-organizing-team'),
    initiative.estimatedUnitSize != null
      ? enc(visible('data.inv.field.estimated-unit-size', String(initiative.estimatedUnitSize)), 1)
      : notStored('data.inv.field.estimated-unit-size', 'data.inv.fieldNote.not-set-the-organizer-has-not-estimated-the'),
    participationEntries > 0
      ? enc(
          visible(
            'data.inv.field.participation-history',
            { key: 'data.inv.fieldValue.participation-entries', params: { count: participationEntries } },
            'data.inv.fieldNote.participation-history',
          ),
          1,
        )
      : notStored('data.inv.field.participation-history', 'data.inv.fieldNote.nothing-has-ended-yet'),
    ...(await groupOrganizingFields(db, initiative.id, decryptContent)),
    initiative.industry != null
      ? enc(visible('data.inv.field.industry', initiative.industry), 1)
      : notStored('data.inv.field.industry', 'data.inv.fieldNote.not-set-the-organizer-has-not-chosen-a'),
    enc(visible('data.inv.field.workplace-already-has-a-union', yesNo(initiative.hasExistingUnion)), 1),
    initiative.unionDriveStartedAt
      ? encIfPresent(dateField('data.inv.field.union-drive-started', initiative.unionDriveStartedAt), 1)
      : visible('data.inv.field.union-drive-started', 'data.inv.fieldValue.no'),
    dateField('data.inv.field.strike-date', initiative.strikeDate),
    encIfPresent(dateField('data.inv.field.strike-end', initiative.strikeEnd), 1),
    detailsField('data.inv.field.strike-details', strikeDetails, initiative.strikeDetailsSealed, 'strike-details'),
    dateField('data.inv.field.strike-last-changed', initiative.strikeRescheduledAt),
    ...(await strikeShiftFields(db, initiative.id, 'group', decryptContent)),
    dateField('data.inv.field.meeting-date', initiative.meetingDate),
    encIfPresent(dateField('data.inv.field.meeting-end', initiative.meetingEnd), 1),
    detailsField('data.inv.field.meeting-details', meetingDetails, initiative.meetingDetailsSealed, 'meeting-details'),
    visible('data.inv.field.check-in-enabled', yesNo(initiative.checkinEnabled)),
    checkinCodeField(initiative, isLead),
    initiative.checkinStartedAt
      ? encIfPresent(dateField('data.inv.field.check-in-started', initiative.checkinStartedAt), 1)
      : notStored('data.inv.field.check-in-started', 'data.inv.fieldNote.no-check-in-has-been-started-for-this-strike'),
    initiative.checkinStrikeDate
      ? encIfPresent(dateField('data.inv.field.which-strike-the-code-is-for', initiative.checkinStrikeDate), 1)
      : notStored(
          'data.inv.field.which-strike-the-code-is-for',
          'data.inv.fieldNote.no-code-is-stored-so-no-strike-is-named',
        ),
    hiddenFromYou('data.inv.field.encryption-keys', 'data.inv.fieldNote.only-references-are-stored-the-keys-themselves'),
    dateField('data.inv.field.created', initiative.createdAt),
    dateField('data.inv.field.last-organizer-activity', initiative.lastOrganizerActivityAt),
  ];

  fields.push(...(await joiningFields(db, initiative, isLead)));

  if (initiative.verificationMethod === 'sso_microsoft') {
    fields.push(
      isOrganizer
        ? initiative.entraTenantId != null
          ? enc(visible('data.inv.field.bound-microsoft-tenant', initiative.entraTenantId), 1)
          : notStored('data.inv.field.bound-microsoft-tenant')
        : enc(hiddenFromYou('data.inv.field.bound-microsoft-tenant', 'data.inv.fieldNote.visible-only-to-organizers'), 1),
    );
  }

  const { rows: takedowns } = await db.query<{ total: string; open: string }>(
    `select count(*)::text as total,
            count(*) filter (where restored_at is null and post_id is not null)::text as open
       from withheld_cases where initiative_id = $1`,
    [initiative.id],
  );

  const everWithheld = Number(takedowns[0]?.total ?? 0);
  if (everWithheld > 0) {
    fields.push(
      visible('data.inv.field.copyright-takedowns', String(everWithheld)),
      visible('data.inv.field.copyright-takedowns-still-withheld', String(Number(takedowns[0]?.open ?? 0))),
    );
  }

  return {
    key: 'initiative',
    title: invCopy.initiative.title,
    description: invCopy.initiative.description,
    records: [{ fields }],
  };
}

function checkinCodeField(initiative: Initiative, isLead: boolean): DataField {
  if (!initiative.checkinCode) {
    return notStored('data.inv.field.check-in-code', 'data.inv.fieldNote.no-code-is-stored-a-check-in-creates-one');
  }
  return isLead
    ? encIfPresent(valueField('data.inv.field.check-in-code', initiative.checkinCode), 1)
    : enc(
        hiddenFromYou('data.inv.field.check-in-code', 'data.inv.fieldNote.visible-only-to-the-organizer-and-co-organizers-who'),
        1,
      );
}

// The organizer's account, each credential answered for its own holder: the key and recovery code as
// one-way hashes, attestations, policy acceptances and notification settings, decrypted only for that
// holder. Anyone else sees them listed and withheld, and an earlier organizer's record names nobody.
interface OrganizerAccount {
  seatFields: DataField[];
  ownRetired: DataRecord[];
  othersRetired: DataRecord[];
}

async function organizerAccount(
  db: Pool,
  initiativeId: string,
  verificationMethod: string,
  viewerParticipantId: string | null,
  decryptContent: DecryptContent,
): Promise<OrganizerAccount> {
  const { rows } = await db.query<{
    id: string;
    participant_id: string;
    created_at: Date;
    revoked_at: Date | null;
    signup_meta_enc: Buffer | null;
    member_handle: string | null;
    has_identity_digest: boolean;
    has_recovery_code: boolean;
    recovery_acknowledged: boolean;
    has_locked_key: boolean;
  }>(
    `select c.id, c.participant_id, c.created_at, c.revoked_at, c.signup_meta_enc, p.handle as member_handle,
            (p.identity_digest is not null) as has_identity_digest,
            (c.recovery_selector is not null) as has_recovery_code,
            c.recovery_code_acknowledged as recovery_acknowledged,
            (c.private_key_by_key is not null) as has_locked_key
     from organizer_credentials c
     left join participants p on p.id = c.participant_id
     where c.initiative_id = $1 order by c.created_at`,
    [initiativeId],
  );

  const live = rows.find((r) => r.revoked_at === null);
  const ownsRow = (row: { participant_id: string }): boolean =>
    viewerParticipantId !== null && row.participant_id === viewerParticipantId;
  const viewerOwnsSeat = live !== undefined && ownsRow(live);

  const pendingResetFor = async (row: { id: string }): Promise<boolean> =>
    hasLiveRecoveryRequest(db, { organizerCredentialId: row.id });
  const hasPendingOrganizerReset = viewerOwnsSeat ? await pendingResetFor(live) : false;

  const { rows: contactRows } = await db.query<{
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_email_undeliverable_at: Date | null;
    notify_phone: boolean;
    notify_lang: string | null;
  }>(
    `select notify_email, notify_email_digests, notify_email_undeliverable_at, notify_phone, notify_lang
       from organizer_contacts where initiative_id = $1`,
    [initiativeId],
  );
  const organizerNotify = {
    email: contactRows[0]?.notify_email ?? false,
    emailDigests: contactRows[0]?.notify_email_digests ?? true,
    emailUndeliverableAt: contactRows[0]?.notify_email_undeliverable_at ?? null,
    phone: contactRows[0]?.notify_phone ?? false,
    lang: contactRows[0]?.notify_lang ?? null,
  };

  const notifyFields: DataField[] = viewerOwnsSeat
    ? [
        organizerNotify.email
          ? enc(
              hiddenFromYou('data.inv.field.notification-email','data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable',
              ),
              2,
            )
          : notStored('data.inv.field.notification-email', 'data.inv.fieldNote.you-have-not-given-a-notification-email-so'),
        organizerNotify.email
          ? organizerNotify.emailDigests
            ? visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.yes', 'data.inv.fieldNote.updates-and-security-notices-about-your-role-are-sent')
            : visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.no', 'data.inv.fieldNote.your-notification-email-is-kept-for-a-new-organizer')
          : visible('data.inv.field.notification-email-used-for-updates', organizerNotify.emailDigests ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no', 'data.inv.fieldNote.nothing-is-sent-because-no-notification-email'),
        ...(organizerNotify.emailUndeliverableAt
          ? [visible('data.inv.field.notification-email-delivery', 'data.inv.fieldValue.rejected-by-the-mail-provider', 'data.inv.fieldNote.mail-to-this-address-was-refused-so-updates')]
          : []),
        organizerNotify.phone
          ? enc(
              hiddenFromYou('data.inv.field.notification-phone','data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable',
              ),
              2,
            )
          : notStored('data.inv.field.notification-phone', 'data.inv.fieldNote.you-have-not-given-a-notification-number-so'),
        organizerNotify.lang !== null
          ? visible('data.inv.field.notification-language', notifyLanguageValue(organizerNotify.lang), 'data.inv.fieldNote.the-language-your-notifications-are-written')
          : notStored('data.inv.field.notification-language', 'data.inv.fieldNote.you-have-not-chosen-a-notification-language'),
      ]
    : [
        hiddenFromYou('data.inv.field.notification-preference-contact','data.inv.fieldNote.the-organizers-own-notification-opt-in-this-is',
        ),
      ];

  const hasIdentityDigest = live?.has_identity_digest ?? false;
  const workEmailField: DataField =
    !hasIdentityDigest
      ? notStored('data.inv.field.work-email',
          viewerOwnsSeat
            ? 'data.inv.fieldNote.used-once-to-prove-you-work-at-this-employer': 'data.inv.fieldNote.the-organizers-work-email-was-used-once-at',
        )
      : verificationMethod === 'email_code'
      ? notStored('data.inv.field.work-email',
          viewerOwnsSeat
            ? 'data.inv.fieldNote.used-once-to-email-your-sign-in-code-when-you': 'data.inv.fieldNote.the-organizers-work-email-is-used-once-to-send',
        )
      : notStored('data.inv.field.work-email',
          viewerOwnsSeat
            ? 'data.inv.fieldNote.not-received-you-verified-with-your-companys': 'data.inv.fieldNote.not-received-the-organizer-verified-with',
        );

  const credentialFields = async (row: (typeof rows)[number], owned: boolean): Promise<DataField[]> => {
    const isLive = row.revoked_at === null;
    const theirs: Copy = isLive
      ? 'data.inv.fieldNote.the-organizers-own-account-metadata'
      : 'data.inv.fieldNote.an-earlier-organizers-own-account-record-only-they';
    let meta: AcceptanceMeta & { ageAttestedAt?: string | null; usAttestedAt?: string | null } = {};
    if (owned && row.signup_meta_enc) {
      try {
        meta = JSON.parse(await decryptContent(row.signup_meta_enc));
      } catch {
        meta = {};
      }
    }
    const pendingReset = owned ? (isLive ? hasPendingOrganizerReset : await pendingResetFor(row)) : false;
    const attestFmt = (iso: string | null | undefined): string => (iso ? fmt(new Date(iso)) : 'Not recorded');
    return [
      ...(isLive ? [workEmailField] : []),
      oneWay('data.inv.field.organizer-key', 'data.inv.fieldNote.the-key-is-shown-once-at-creation-and-never'),
      owned
        ? !row.has_recovery_code
          ? notStored('data.inv.field.organizer-recovery-code', 'data.inv.fieldNote.you-have-no-recovery-code-so-nothing-is')
          : oneWay('data.inv.field.organizer-recovery-code', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-the-key')
        : hiddenFromYou('data.inv.field.organizer-recovery-code', theirs),
      owned
        ? valueField(
            'data.inv.field.organizer-recovery-code-saved',
            row.recovery_acknowledged ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no',
            'data.inv.fieldNote.whether-you-have-said-you-saved-the-code-that',
          )
        : hiddenFromYou('data.inv.field.organizer-recovery-code-saved', theirs),
      owned
        ? pendingReset
          ? visible(
              'data.inv.field.organizer-reset-link-pending',
              'data.inv.fieldValue.yes',
              'data.inv.fieldNote.a-reset-link-was-requested-for-your-account',
            )
          : notStored('data.inv.field.organizer-reset-link-pending', 'data.inv.fieldNote.no-reset-link-is-waiting-for-your-account')
        : hiddenFromYou('data.inv.field.organizer-reset-link-pending', theirs),
      ...(isLive
        ? []
        : [
            owned
              ? row.has_locked_key
                ? oneWay(KEYS_LABEL, 'data.inv.fieldNote.your-private-key-locked-on-your-device-by-this')
                : notStored(KEYS_LABEL, 'data.inv.fieldNote.none-was-locked-under-this-earlier-organizer-key')
              : oneWay(KEYS_LABEL, 'data.inv.fieldNote.every-members-keys-are-stored-locked-only-that'),
          ]),
      owned ? dateField('data.inv.field.created', row.created_at) : hiddenFromYou('data.inv.field.created', theirs),
      owned
        ? visible('data.inv.field.status', row.revoked_at ? 'data.inv.fieldValue.revoked': 'data.inv.fieldValue.active')
        : hiddenFromYou('data.inv.field.status', theirs),
      enc(
        owned
          ? visible('data.inv.field.confirmed-18-or-older', attestFmt(meta.ageAttestedAt))
          : hiddenFromYou('data.inv.field.confirmed-18-or-older', theirs),
        1,
      ),
      enc(
        owned
          ? visible('data.inv.field.confirmed-located-in-the-us', attestFmt(meta.usAttestedAt))
          : hiddenFromYou('data.inv.field.confirmed-located-in-the-us', theirs),
        1,
      ),
      enc(
        owned
          ? visible('data.inv.field.terms-accepted',
              meta.termsVersion
                ? acceptanceLine(meta.termsVersion, meta.termsAcceptedAt, meta.termsSha256, meta.termsLanguage, attestFmt)
                : 'data.inv.fieldValue.not-recorded',
              'data.inv.fieldNote.the-long-value-is-a-fingerprint-of-the-exact',
            )
          : hiddenFromYou('data.inv.field.terms-accepted', theirs),
        1,
      ),
      ...(owned && acceptanceHistory(meta, attestFmt)
        ? [enc(visible('data.inv.field.earlier-terms-accepted', acceptanceHistory(meta, attestFmt)!, 'data.inv.fieldNote.kept-so-the-record-can-say-what-you-agreed'), 1)]
        : []),
    ];
  };
  const retired = rows.filter((r) => r.revoked_at !== null);
  const ownRetired: DataRecord[] = [];
  const othersRetired: DataRecord[] = [];
  for (const row of retired) {
    const owned = ownsRow(row);
    const record: DataRecord = {
      title: owned ? invCopy.participants.earlierOrganizerAccount.yours : invCopy.participants.earlierOrganizerAccount.withheld,
      fields: await credentialFields(row, owned),
    };
    (owned ? ownRetired : othersRetired).push(record);
  }
  return {
    seatFields: [...notifyFields, ...(live ? await credentialFields(live, viewerOwnsSeat) : [])],
    ownRetired,
    othersRetired,
  };
}

// The member list as the main organizer sees it: each member's role, member ID, display name, avatar,
// mark, a coarse join time and whether they can post. On other members' rows, mutes, confirmation,
// check-in, read times, recovery, contact, attestations and display settings are withheld.
function organizerParticipantRecord(row: {
  handle: string;
  username: string | null;
  has_username_hash: boolean;
  has_username_digest: boolean;
  avatar: string;
  emblem: string | null;
  can_post: boolean;
  operator_muted: boolean;
  operator_mute_ref: string | null;
  co_organizer_revoked_unseen: boolean;
  identity_notice_dismissed_at: Date | null;
  markers?: MarkerState | null;
  sealed: GroupSealed;
  teamReads?: { count: number; last: Date | null };
  former_organizer_at: Date | null;
  recovery_selector: string | null;
  recovery_code_acknowledged: boolean;
  bucket: string;
  is_organizer: boolean;
  co_organizer_state: string;
  has_identity_digest: boolean;
  confirmed: boolean;
  verification_method: string;
  organizerFields?: DataField[];
  organizingFields: DataField[];
  displayFields: DataField[];
  keyFields: DataField[];
}): DataRecord {
  return {
    title: invCopy.participants.recordTitle(row.is_organizer, row.username ?? (row.has_username_hash ? row.handle : null), row.handle),
    fields: [
      visible('data.inv.field.role',
        row.is_organizer
          ? 'data.inv.fieldValue.organizer': row.co_organizer_state === 'accepted'
            ? 'data.inv.fieldValue.co-organizer': row.co_organizer_state === 'pending'
              ? 'data.inv.fieldValue.member-invited-to-co-organize': 'data.inv.fieldValue.member',
        row.is_organizer
          ? 'data.inv.fieldNote.you-hold-a-member-record-like-everyone-else': undefined,
      ),
      visible('data.inv.field.member-id',
        row.handle,'data.inv.fieldNote.a-short-random-tag-for-this-member-unique-to',
      ),
      ...usernameRow(row.username, row.has_username_hash, () => visible('data.inv.field.username', row.username!), 'data.inv.fieldNote.this-member-has-not-chosen-a-display-name'),
      enc(visible('data.inv.field.avatar', row.avatar), 1),
      row.emblem
        ? enc(visible('data.inv.field.avatar-emblem', row.emblem), 1)
        : notStored('data.inv.field.avatar-emblem',
            row.is_organizer
              ? 'data.inv.fieldNote.you-have-not-chosen-an-emblem-yet': 'data.inv.fieldNote.emblems-mark-the-badge-of-whoever-runs-the',
          ),
      visible('data.inv.field.when-they-joined', BUCKET_LABEL[row.bucket] ?? row.bucket, 'data.inv.fieldNote.you-get-a-coarse-bucket-the-exact-time-is'),
      row.is_organizer ? membershipField(row.confirmed, row.verification_method) : hiddenFromYou('data.inv.field.membership'),
      visible('data.inv.field.can-post-in-chat', yesNo(row.is_organizer ? row.can_post && !row.operator_muted : row.can_post)),
      row.is_organizer
        ? row.operator_muted
          ? visible('data.inv.field.muted-by-the-team','data.inv.fieldValue.yes','data.inv.fieldNote.a-platform-moderator-turned-off-your-posting',
            )
          : visible('data.inv.field.muted-by-the-team', 'data.inv.fieldValue.no')
        : hiddenFromYou('data.inv.field.muted-by-the-team', 'data.inv.fieldNote.whether-a-platform-moderator-turned-off-this'),
      teamMuteReferenceField(row.operator_mute_ref, row.is_organizer),
      hiddenFromYou('data.inv.field.checked-in', 'data.inv.fieldNote.whether-this-person-checked-in-at-the-strike'),
      row.is_organizer
        ? notStored('data.inv.field.co-organizer-removal-notice', 'data.inv.fieldNote.nothing-to-tell-you-the-flag-is-only-set')
        : hiddenFromYou('data.inv.field.co-organizer-removal-notice', 'data.inv.fieldNote.whether-they-are-still-waiting-to-be-told-a-co'),
      ...(row.is_organizer
        ? ([
            ownMarkerField('data.inv.field.last-read-the-general-feed', row.markers ?? null, 'feed', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-organizers-room', row.markers ?? null, 'room', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-support-chat', row.markers ?? null, 'support', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-conversation-with-the-team', row.markers ?? null, 'team', READ_NOTE),
            ...ownTeamReadFields(row.teamReads ?? { count: 0, last: null }),
            ownMarkerField('data.inv.field.last-read-the-verified-chat', row.markers ?? null, 'verified', READ_NOTE),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-feed', row.markers ?? null, 'refsFeed', REFS_NOTE),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-room', row.markers ?? null, 'refsRoom', REFS_NOTE),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-verified-chat', row.markers ?? null, 'refsVerified', REFS_NOTE),
            dateField('data.inv.field.identity-notice-dismissed', row.identity_notice_dismissed_at, 'data.inv.fieldNote.kept-so-the-safety-note-stays-dismissed-when'),
            hiddenFromYou('data.inv.field.reset-link-pending', 'data.inv.fieldNote.whether-somebody-else-is-recovering-their-own'),
            dateField('data.inv.field.stopped-being-the-organizer', row.former_organizer_at, 'data.inv.fieldNote.set-only-when-a-transfer-moved-the-initiative'),
          ] as DataField[])
        : ([
            othersMarkerField('data.inv.field.last-read-the-general-feed', OTHERS_READ_NOTE),
            othersMarkerField('data.inv.field.last-read-the-organizers-room', OTHERS_READ_NOTE),
            othersMarkerField('data.inv.field.last-read-the-support-chat', OTHERS_READ_NOTE),
            othersMarkerField('data.inv.field.last-read-the-conversation-with-the-team', OTHERS_READ_NOTE),
            ...othersTeamReadFields(),
            othersMarkerField('data.inv.field.last-read-the-verified-chat', OTHERS_READ_NOTE),
            othersMarkerField('data.inv.field.references-note-cleared-in-the-feed', OTHERS_REFS_NOTE),
            othersMarkerField('data.inv.field.references-note-cleared-in-the-room', OTHERS_REFS_NOTE),
            othersMarkerField('data.inv.field.references-note-cleared-in-the-verified-chat', OTHERS_REFS_NOTE),
          ] as DataField[])),
      row.has_username_digest
        ? keyedOneWay('data.inv.field.username-index','data.inv.fieldNote.a-one-way-hmac-of-their-username-stored-so-two')
        : notStored('data.inv.field.username-index', row.has_username_hash ? 'data.inv.fieldNote.not-kept-their-display-name-reaches-us-only-as' : 'data.inv.fieldNote.this-member-has-not-chosen-a-display-name'),
      row.has_username_hash
        ? keyedOneWay('data.inv.field.username-sign-in-index', 'data.inv.fieldNote.a-one-way-hmac-of-a-hash-their-phone-makes-of-their-username')
        : notStored('data.inv.field.username-sign-in-index', 'data.inv.fieldNote.this-member-has-not-chosen-a-display-name'),
      ...(row.is_organizer
        ? []
        : [notStored('data.inv.field.work-email', 'data.inv.fieldNote.never-stored-we-keep-only-the-one-way-digest')]),
      row.has_identity_digest
        ? keyedOneWay('data.inv.field.identity-digest', 'data.inv.fieldNote.a-one-way-hmac-used-only-to-prevent-double')
        : notStored('data.inv.field.identity-digest','data.inv.fieldNote.none-held-for-this-record-it-predates',
          ),
      row.is_organizer
        ? notStored('data.inv.field.password', 'data.inv.fieldNote.you-sign-in-with-your-organizer-key-not-a')
        : passwordField('data.inv.field.password', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-the', row.sealed.passwords),
      row.recovery_selector === null
        ? notStored('data.inv.field.recovery-code', 'data.inv.fieldNote.everybody-has-one-and-nobody-can-read-any')
        : oneWay('data.inv.field.recovery-code', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-a-lost'),
      row.is_organizer
        ? valueField(
            'data.inv.field.recovery-code-saved',
            row.recovery_code_acknowledged ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no',
            'data.inv.fieldNote.whether-you-have-said-you-saved-your-recovery',
          )
        : hiddenFromYou('data.inv.field.recovery-code-saved', 'data.inv.fieldNote.whether-somebody-else-saved-their-code-is'),
      ...(row.is_organizer
        ? []
        : [
            hiddenFromYou('data.inv.field.notification-preference-contact', 'data.inv.fieldNote.organizers-never-see-whether-how-or-where-a'),
            enc(hiddenFromYou('data.inv.field.confirmed-18-or-older', 'data.inv.fieldNote.their-signup-age-attestation-a-timestamp-is'), 1),
            enc(hiddenFromYou('data.inv.field.confirmed-located-in-the-us', 'data.inv.fieldNote.their-signup-us-location-attestation-a'), 1),
            enc(hiddenFromYou('data.inv.field.terms-accepted', 'data.inv.fieldNote.the-policy-version-this-person-accepted-at'), 1),
          ]),
      ...row.organizingFields,
      ...row.displayFields,
      ...row.keyFields,
      ...(row.organizerFields ?? []),
    ],
  };
}

// Check-in times are not read for the member list, so it shows nobody's attendance.
async function pageParticipants(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  verificationMethod: string,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  if (viewer.role !== 'organizer') {
    return otherMemberRecords(db, initiativeId, viewer, decryptContent, {
      limit: opts.limit,
      cursor: opts.cursor,
      skipOrganizer: true,
    });
  }
  const offset = decOffset(opts.cursor);
  const { rows } = await db.query<{ handle: string; username_enc: Buffer | null; avatar_enc: Buffer | null; emblem_enc: Buffer | null; can_post: boolean; operator_muted: boolean; operator_mute_ref: string | null; co_organizer_revoked_unseen: boolean; identity_notice_dismissed_at: Date | null; recovery_selector: string | null; recovery_code_acknowledged: boolean; bucket: string; is_organizer: boolean; co_organizer_state: string; has_identity_digest: boolean; former_organizer_at: Date | null; confirmed: boolean; organizing_meta_enc: Buffer | null; display_settings_enc: Buffer | null; public_key: string | null; password_salt: string | null; locked_by_password: boolean; locked_by_recovery: boolean; locked_by_organizer_key: boolean; has_second_half: boolean; has_username_sealed: boolean; has_username_self: boolean; has_username_hash: boolean; has_username_digest: boolean; username_sealed: Buffer | null; username_hash_enc: Buffer | null; sign_public_key: string | null; has_sign_locked: boolean; has_key_confirmed: boolean; team_can_write_enc: Buffer | null; }>(
    `select handle, username_enc, avatar_enc, emblem_enc, can_post, operator_muted, operator_mute_ref, is_organizer, co_organizer_state, co_organizer_revoked_unseen,
            identity_notice_dismissed_at, confirmed, organizing_meta_enc, display_settings_enc, public_key, password_salt,
            (private_key_by_password is not null) as locked_by_password,
            (private_key_by_recovery is not null) as locked_by_recovery,
            exists (select 1 from organizer_credentials oc
                     where oc.participant_id = participants.id and oc.revoked_at is null and oc.private_key_by_key is not null) as locked_by_organizer_key,
            exists (select 1 from member_second_keys s where s.participant_id = participants.id and s.public_key = participants.public_key) as has_second_half,
            (username_sealed is not null) as has_username_sealed, (username_self is not null) as has_username_self,
            (username_hash_enc is not null) as has_username_hash, (username_digest is not null) as has_username_digest,
            username_sealed, username_hash_enc, sign_public_key, (sign_private_locked is not null) as has_sign_locked,
            (key_confirmed_enc is not null) as has_key_confirmed, team_can_write_enc,
            former_organizer_at,
            recovery_selector, recovery_code_acknowledged,
            (identity_digest is not null) as has_identity_digest,
            case
              when joined_at >= now() - interval '1 day' then 'today'
              when joined_at >= now() - interval '7 days' then 'this_week'
              when joined_at >= now() - interval '30 days' then 'this_month'
              else 'earlier'
            end as bucket
     from participants where initiative_id = $1 order by is_organizer desc, id limit $2 offset $3`,
    [initiativeId, opts.limit + 1, offset],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const account = page.some((r) => r.is_organizer)
    ? await organizerAccount(db, initiativeId, verificationMethod, viewer.participantId, decryptContent)
    : null;
  const areas = await areasFor(db, initiativeId, decryptContent);
  const asOf = organizingAsOf(viewer);
  const sealed = await groupSealed(db, initiativeId);
  const records = await Promise.all(
    page.map(async (row) =>
      organizerParticipantRecord({
        organizingFields: row.is_organizer
          ? ownOrganizingFields(await decryptOrganizingMeta(decryptContent, row.organizing_meta_enc), areas)
          : await (async () => {
              const meta = await decryptOrganizingMeta(decryptContent, row.organizing_meta_enc);
              return othersOrganizingFields(visibleLevelFor(meta, true, asOf), { at: meta?.verifiedAt });
            })(),
        displayFields: row.is_organizer ? ownDisplayFields(await decryptDisplaySettings(decryptContent, row.display_settings_enc)) : othersDisplayFields(),
        keyFields: row.is_organizer
          ? ownKeyFields(row, true, await ownNameOpening(row, decryptContent), await ownCanWrite(row, decryptContent))
          : othersKeyFields(sealed.secondHalves, true, row.username_enc === null ? await ownNameOpening(row, decryptContent) : null),
        handle: row.handle,
        is_organizer: row.is_organizer,
        co_organizer_state: row.co_organizer_state,
        has_identity_digest: row.has_identity_digest,
        organizerFields: row.is_organizer ? account?.seatFields : undefined,
        username: await decryptName(decryptContent, row.username_enc),
        has_username_hash: row.has_username_hash,
        has_username_digest: row.has_username_digest,
        avatar: await decryptAvatar(decryptContent, row.avatar_enc),
        emblem: await decryptName(decryptContent, row.emblem_enc),
        can_post: row.can_post,
        operator_muted: row.operator_muted,
        operator_mute_ref: row.operator_mute_ref,
        co_organizer_revoked_unseen: row.co_organizer_revoked_unseen,
        former_organizer_at: row.former_organizer_at,
        recovery_selector: row.recovery_selector,
        recovery_code_acknowledged: row.recovery_code_acknowledged,
        markers: row.is_organizer && viewer.participantId ? await readMarkerState(db, km, viewer.participantId) : undefined,
        sealed,
        teamReads: row.is_organizer ? await ownTeamThreadReads(db, viewer.participantId) : undefined,
        identity_notice_dismissed_at: row.identity_notice_dismissed_at,
        bucket: row.bucket,
        confirmed: row.confirmed,
        verification_method: verificationMethod,
      }),
    ),
  );
  const withRetired = account
    ? records.flatMap((record, i) =>
        page[i]?.is_organizer ? [record, ...account.ownRetired, ...account.othersRetired] : [record],
      )
    : records;
  return { records: withRetired, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

// The members section. The main organizer gets the member list. Anyone else gets their own record, the
// organizer's record with the account part withheld, and a record for each other member.
async function buildParticipantsCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  verificationMethod: string,
  km: ContentDecryptor,
): Promise<DataCategory> {
  if (viewer.role === 'organizer') {
    const [page, total] = await Promise.all([
      pageParticipants(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent, verificationMethod, km),
      countRows(db, 'select count(*) as count from participants where initiative_id = $1', [initiativeId]),
    ]);
    return {
      key: 'participants',
      title: invCopy.participants.title,
      description: invCopy.participants.organizerDescription(page.hasMore),
      records: page.records,
      note: invCopy.participants.countNote(total),
      pagination: { hasMore: page.hasMore, cursor: page.cursor },
    };
  }

  const { rows } = await db.query<{
    handle: string;
    co_organizer_state: string;
    co_organizer_revoked_unseen: boolean;
    username_enc: Buffer | null;
    avatar_enc: Buffer | null;
    emblem_enc: Buffer | null;
    can_post: boolean;
    operator_muted: boolean;
    operator_mute_ref: string | null;
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_email_undeliverable_at: Date | null;
    notify_phone: boolean;
    notify_lang: string | null;
    identity_notice_dismissed_at: Date | null;
    password_sealed: boolean | null;
    former_organizer_at: Date | null;
    recovery_selector: string | null;
    recovery_code_acknowledged: boolean;
    joined_at: Date;
    signup_meta_enc: Buffer | null;
    confirmed: boolean;
    organizing_meta_enc: Buffer | null;
    display_settings_enc: Buffer | null;
    public_key: string | null;
    password_salt: string | null;
    locked_by_password: boolean; locked_by_recovery: boolean; locked_by_organizer_key: boolean; has_second_half: boolean;
    has_username_sealed: boolean; has_username_self: boolean; has_username_hash: boolean; has_username_digest: boolean;
    username_sealed: Buffer | null; username_hash_enc: Buffer | null;
    sign_public_key: string | null; has_sign_locked: boolean; has_key_confirmed: boolean; team_can_write_enc: Buffer | null;
  }>(
    `select handle, username_enc, avatar_enc, emblem_enc, can_post, is_organizer, co_organizer_state, co_organizer_revoked_unseen,
            (identity_digest is not null) as has_identity_digest, operator_muted, operator_mute_ref, notify_email, notify_email_digests, notify_email_undeliverable_at, notify_phone, notify_lang, joined_at, signup_meta_enc,
            (password_hash like 'k1.%') as password_sealed,
            identity_notice_dismissed_at, former_organizer_at,
            recovery_selector, recovery_code_acknowledged, confirmed, organizing_meta_enc, display_settings_enc,
            (private_key_by_password is not null) as locked_by_password,
            (private_key_by_recovery is not null) as locked_by_recovery,
            exists (select 1 from organizer_credentials oc
                     where oc.participant_id = participants.id and oc.revoked_at is null and oc.private_key_by_key is not null) as locked_by_organizer_key,
            exists (select 1 from member_second_keys s where s.participant_id = participants.id and s.public_key = participants.public_key) as has_second_half,
            public_key, password_salt,
            (username_sealed is not null) as has_username_sealed, (username_self is not null) as has_username_self,
            (username_hash_enc is not null) as has_username_hash, (username_digest is not null) as has_username_digest,
            username_sealed, username_hash_enc, sign_public_key, (sign_private_locked is not null) as has_sign_locked,
            (key_confirmed_enc is not null) as has_key_confirmed, team_can_write_enc
     from participants where id = $1 and initiative_id = $2`,
    [viewer.subjectId, initiativeId],
  );
  const me = rows[0];
  const ownMarkers = me ? await readMarkerState(db, km, viewer.subjectId) : null;
  const ownCheckinSeat = me ? await answerSeat(db, km, viewer.subjectId) : null;
  const ownCheckedInAt = ownCheckinSeat
    ? ((await db.query<{ checked_in_at: Date }>('select checked_in_at from strike_checkins where member_link = $1', [seatLink(ownCheckinSeat, 'checkin')]))
        .rows[0]?.checked_in_at ?? null)
    : null;
  const hasPendingReset = me ? await hasLiveRecoveryRequest(db, { participantId: viewer.subjectId }) : false;
  let signupMeta: AcceptanceMeta & { identityMethod?: string; ageAttestedAt?: string | null; usAttestedAt?: string | null } = {};
  if (me?.signup_meta_enc) {
    try {
      signupMeta = JSON.parse(await decryptContent(me.signup_meta_enc));
    } catch {
      signupMeta = {};
    }
  }
  const attestFmt = (iso: string | null | undefined): string => (iso ? fmt(new Date(iso)) : 'Not recorded');
  const myAvatar = me ? await decryptAvatar(decryptContent, me.avatar_enc) : DEFAULT_AVATAR;
  const myUsername = me ? await decryptName(decryptContent, me.username_enc) : null;
  const myEmblem = await decryptName(decryptContent, me?.emblem_enc ?? null);
  const myOrganizing = ownOrganizingFields(await decryptOrganizingMeta(decryptContent, me?.organizing_meta_enc ?? null), await areasFor(db, initiativeId, decryptContent));

  const others = Math.max(
    0,
    (await countRows(db, 'select count(*) as count from participants where initiative_id = $1', [initiativeId])) - 1,
  );

  const otherPage = await otherMemberRecords(db, initiativeId, viewer, decryptContent, {
    limit: DATA_PAGE_SIZE,
    cursor: null,
    skipOrganizer: true,
  });
  const namedRecords = otherPage.records;
  const organizerNamed = await organizerMemberRow(db, initiativeId);

  // A member's own record shows their join time as stored and their check-in. Their notification address
  // and number are encrypted with the contact key, and are listed without being shown, even to them.
  const ownRecords: DataRecord[] = me
    ? [
        {
          title: invCopy.participants.selfTitle(myUsername ?? (me.has_username_hash ? me.handle : null)),
          fields: [
            ...(me.co_organizer_revoked_unseen
              ? [
                  visible('data.inv.field.co-organizer-removal-notice','data.inv.fieldValue.waiting-to-be-shown-to-you','data.inv.fieldNote.a-flag-saying-you-still-have-to-be-told-your',
                  ),
                ]
              : [
                  notStored('data.inv.field.co-organizer-removal-notice','data.inv.fieldNote.nothing-to-tell-you-the-flag-is-only-set',
                  ),
                ]),
            visible('data.inv.field.role',
              me.co_organizer_state === 'accepted'
                ? 'data.inv.fieldValue.co-organizer': me.co_organizer_state === 'pending'
                  ? 'data.inv.fieldValue.member-invited-to-co-organize': 'data.inv.fieldValue.member',
              me.co_organizer_state === 'accepted'
                ? 'data.inv.fieldNote.you-accepted-an-invitation-to-help-run-this': undefined,
            ),
            visible('data.inv.field.member-id',
              me.handle,'data.inv.fieldNote.a-short-random-tag-for-you-unique-to-this',
            ),
            membershipField(me.confirmed, verificationMethod),
            ...usernameRow(
              myUsername,
              me.has_username_hash,
              () => visible('data.inv.field.username', myUsername!, 'data.inv.fieldNote.shown-to-other-members-on-the-participants'),
              'data.inv.fieldNote.you-have-not-chosen-a-display-name',
            ),
            enc(visible('data.inv.field.avatar', myAvatar, 'data.inv.fieldNote.shown-to-other-members-on-the-participants-2'), 1),
            myEmblem
              ? enc(
                  visible('data.inv.field.avatar-emblem',
                    myEmblem,'data.inv.fieldNote.the-mark-on-your-badge-that-shows-other',
                  ),
                  1,
                )
              : notStored('data.inv.field.avatar-emblem','data.inv.fieldNote.emblems-mark-the-badge-of-whoever-runs-the',
                ),
            enc(visible('data.inv.field.verification-method', signupMeta.identityMethod ?? 'Not recorded'), 1),
            dateField('data.inv.field.joined', me.joined_at),
            visible('data.inv.field.checked-in', ownCheckedInAt ? fmt(ownCheckedInAt) : 'data.inv.fieldValue.no'),
            visible('data.inv.field.can-post-in-chat', yesNo(me.can_post && !me.operator_muted)),
            me.operator_muted
              ? visible('data.inv.field.muted-by-the-team','data.inv.fieldValue.yes','data.inv.fieldNote.a-platform-moderator-turned-off-your-posting-2',
                )
              : visible('data.inv.field.muted-by-the-team','data.inv.fieldValue.no','data.inv.fieldNote.whether-a-platform-moderator-has-turned-off',
                ),
            teamMuteReferenceField(me.operator_mute_ref, true),
            me.notify_email
              ? enc(hiddenFromYou('data.inv.field.notification-email', 'data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable'), 2)
              : notStored('data.inv.field.notification-email', 'data.inv.fieldNote.you-have-not-given-a-notification-email-so'),
            me.notify_email
              ? me.notify_email_digests
                ? visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.yes', 'data.inv.fieldNote.updates-are-sent-to-the-notification-email')
                : visible('data.inv.field.notification-email-used-for-updates', 'data.inv.fieldValue.no', 'data.inv.fieldNote.your-notification-email-is-kept-only-so-you')
              : visible('data.inv.field.notification-email-used-for-updates', me.notify_email_digests ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no', 'data.inv.fieldNote.nothing-is-sent-because-no-notification-email'),
            ...(me.notify_email_undeliverable_at
              ? [visible('data.inv.field.notification-email-delivery', 'data.inv.fieldValue.rejected-by-the-mail-provider', 'data.inv.fieldNote.mail-to-this-address-was-refused-so-updates')]
              : []),
            me.notify_phone
              ? enc(hiddenFromYou('data.inv.field.notification-phone', 'data.inv.fieldNote.encrypted-with-the-initiative-key-and-readable'), 2)
              : notStored('data.inv.field.notification-phone', 'data.inv.fieldNote.you-have-not-given-a-notification-number-so'),
            me.notify_lang !== null
              ? visible('data.inv.field.notification-language', notifyLanguageValue(me.notify_lang), 'data.inv.fieldNote.the-language-your-notifications-are-written')
              : notStored('data.inv.field.notification-language', 'data.inv.fieldNote.you-have-not-chosen-a-notification-language'),
            ...ownDisplayFields(await decryptDisplaySettings(decryptContent, me.display_settings_enc)),
            ...ownKeyFields(me, false, await ownNameOpening(me, decryptContent), await ownCanWrite(me, decryptContent)),
            ownMarkerField('data.inv.field.last-read-the-general-feed', ownMarkers, 'feed', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-organizers-room', ownMarkers, 'room', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-support-chat', ownMarkers, 'support', READ_NOTE),
            ownMarkerField('data.inv.field.last-read-the-conversation-with-the-team', ownMarkers, 'team', READ_NOTE),
            ...ownTeamReadFields(await ownTeamThreadReads(db, viewer.participantId)),
            ownMarkerField('data.inv.field.last-read-the-verified-chat', ownMarkers, 'verified', READ_NOTE),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-feed', ownMarkers, 'refsFeed', REFS_NOTE),
            dateField('data.inv.field.identity-notice-dismissed', me.identity_notice_dismissed_at, 'data.inv.fieldNote.kept-so-the-safety-note-stays-dismissed-when'),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-room', ownMarkers, 'refsRoom', REFS_NOTE),
            ownMarkerField('data.inv.field.references-note-cleared-in-the-verified-chat', ownMarkers, 'refsVerified', REFS_NOTE),
            dateField('data.inv.field.stopped-being-the-organizer', me.former_organizer_at, 'data.inv.fieldNote.set-only-when-a-transfer-moved-the-initiative'),
            me.has_username_digest
              ? keyedOneWay('data.inv.field.username-index','data.inv.fieldNote.a-one-way-hmac-of-your-display-name-stored-so')
              : notStored('data.inv.field.username-index', me.has_username_hash ? 'data.inv.fieldNote.not-kept-your-display-name-reaches-us-only-as' : 'data.inv.fieldNote.you-have-not-chosen-a-display-name'),
            me.has_username_hash
              ? keyedOneWay('data.inv.field.username-sign-in-index', 'data.inv.fieldNote.a-one-way-hmac-of-a-hash-your-phone-makes-of')
              : notStored('data.inv.field.username-sign-in-index', 'data.inv.fieldNote.you-have-not-chosen-a-display-name'),
            notStored('data.inv.field.work-email', 'data.inv.fieldNote.your-email-is-never-stored-we-keep-only-the'),
            keyedOneWay('data.inv.field.identity-digest',
              signupMeta.identityMethod === 'code'
                ? 'data.inv.fieldNote.you-joined-with-the-code-alone-so-no-work'
                : 'data.inv.fieldNote.a-one-way-hmac-of-your-email-used-only-to'),
            passwordField('data.inv.field.password', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-your', me.password_sealed === true),
            me.recovery_selector === null
              ? notStored('data.inv.field.recovery-code', 'data.inv.fieldNote.everybody-has-one-and-nobody-can-read-any')
              : oneWay('data.inv.field.recovery-code', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-a-lost'),
            valueField(
              'data.inv.field.recovery-code-saved',
              me.recovery_code_acknowledged ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no',
              'data.inv.fieldNote.whether-you-have-said-you-saved-your-recovery',
            ),
            hasPendingReset
              ? visible(
                  'data.inv.field.reset-link-pending',
                  'data.inv.fieldValue.yes',
                  'data.inv.fieldNote.a-reset-link-was-requested-for-your-account',
                )
              : notStored('data.inv.field.reset-link-pending', 'data.inv.fieldNote.no-reset-link-is-waiting-for-your-account'),
            enc(visible('data.inv.field.confirmed-18-or-older', attestFmt(signupMeta.ageAttestedAt)), 1),
            enc(visible('data.inv.field.confirmed-located-in-the-us', attestFmt(signupMeta.usAttestedAt)), 1),
            enc(
              visible('data.inv.field.terms-accepted',
                signupMeta.termsVersion
                  ? acceptanceLine(
                      signupMeta.termsVersion,
                      signupMeta.termsAcceptedAt,
                      signupMeta.termsSha256,
                      signupMeta.termsLanguage,
                      attestFmt,
                    )
                  : 'data.inv.fieldValue.not-recorded',
                'data.inv.fieldNote.the-long-value-is-a-fingerprint-of-the-exact',
              ),
              1,
            ),
            ...(acceptanceHistory(signupMeta, attestFmt)
              ? [enc(visible('data.inv.field.earlier-terms-accepted', acceptanceHistory(signupMeta, attestFmt)!, 'data.inv.fieldNote.kept-so-the-record-can-say-what-you-agreed'), 1)]
              : []),
            ...myOrganizing,
          ],
          deletedOnLeave: true,
        },
      ]
    : [];

  const account = await organizerAccount(db, initiativeId, verificationMethod, viewer.participantId, decryptContent);
  const organizerWithheld = account.seatFields;
  const organizerName = organizerNamed ? await decryptName(decryptContent, organizerNamed.username_enc) : null;
  const organizerOpening = organizerNamed && organizerName === null ? await ownNameOpening(organizerNamed, decryptContent) : null;
  const organizerRecord: DataRecord[] = organizerWithheld.length
    ? [
        {
          title: invCopy.participants.organizerWithheldTitle(organizerName ?? (organizerOpening ? organizerNamed!.handle : null)),
          fields: [
            ...(await namedParticipantRecord({
              handle: organizerNamed?.handle ?? '',
              username: organizerName,
              nameOpening: organizerOpening,
              emblem: await decryptName(decryptContent, organizerNamed?.emblem_enc ?? null),
              isCoOrganizer: false,
              isOrganizer: true,
              sealed: await groupSealed(db, initiativeId),
            })).fields.filter((f) => !organizerWithheld.some((o) => o.label === f.label)),
            ...organizerWithheld,
          ],
        },
      ]
    : [];

  const records: DataRecord[] = [
    ...ownRecords,
    ...account.ownRetired,
    ...organizerRecord,
    ...account.othersRetired,
    ...namedRecords,
  ];

  const note = invCopy.participants.othersNote(others, otherPage.hasMore);

  return {
    key: 'participants',
    title: invCopy.participants.title,
    description: invCopy.participants.participantDescription,
    records,
    note,
    pagination: { hasMore: otherPage.hasMore, cursor: otherPage.cursor },
  };
}

async function organizerMemberRow(
  db: Pool,
  initiativeId: string,
): Promise<{ handle: string; username_enc: Buffer | null; emblem_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null } | null> {
  const { rows } = await db.query<{ handle: string; username_enc: Buffer | null; emblem_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
    'select handle, username_enc, emblem_enc, username_sealed, username_hash_enc from participants where initiative_id = $1 and is_organizer',
    [initiativeId],
  );
  return rows[0] ?? null;
}

// Other members as a member sees them. The organizer, co-organizers and anyone who has posted are named,
// with their member ID, role, mark and any level this viewer may see. Everyone else is a record with every
// value withheld.
async function otherMemberRecords(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  opts: { limit: number; cursor: string | null; skipOrganizer: boolean },
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const { rows } = await db.query<{
    handle: string;
    username_enc: Buffer | null;
    emblem_enc: Buffer | null;
    is_organizer: boolean;
    is_co_organizer: boolean;
    has_posted: boolean;
    organizing_meta_enc: Buffer | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
  }>(
    `select p.handle, p.username_enc, p.emblem_enc, p.is_organizer, p.organizing_meta_enc, p.username_sealed, p.username_hash_enc,
            (p.co_organizer_state = 'accepted') as is_co_organizer,
            ${hasVisiblePost('p', `'all'`)} as has_posted
       from participants p
      where p.initiative_id = $1
        and ($2::uuid is null or p.id <> $2)
        and ($5 = false or not p.is_organizer)
      order by p.is_organizer desc, (p.co_organizer_state = 'accepted') desc, p.id
      limit $3 offset $4`,
    [
      initiativeId,
      viewer.role === 'participant' ? viewer.subjectId : null,
      opts.limit + 1,
      offset,
      opts.skipOrganizer,
    ],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const asOf = organizingAsOf(viewer);
  const sealed = await groupSealed(db, initiativeId);
  const records = await Promise.all(
    page.map(async (row) =>
      row.is_organizer || row.is_co_organizer || row.has_posted
        ? namedParticipantRecord({
            handle: row.handle,
            username: await decryptName(decryptContent, row.username_enc),
            nameOpening: row.username_enc === null ? await ownNameOpening(row, decryptContent) : null,
            emblem: row.emblem_enc ? await decryptContent(row.emblem_enc) : null,
            isCoOrganizer: row.is_co_organizer,
            isOrganizer: row.is_organizer,
            level: visibleLevelFor(await decryptOrganizingMeta(decryptContent, row.organizing_meta_enc), viewer.isLead, asOf),
            sealed,
          })
        : withheldParticipantRecord(sealed),
    ),
  );
  return { records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

async function namedParticipantRecord(member: {
  handle: string;
  username: string | null;
  nameOpening?: SealedOpening | null;
  emblem: string | null;
  isCoOrganizer: boolean;
  isOrganizer?: boolean;
  level?: LadderLevel | null;
  sealed: GroupSealed;
}): Promise<DataRecord> {
  const role = member.isOrganizer ? 'Organizer' : member.isCoOrganizer ? 'Co-organizer' : 'Member';
  const shownName = member.username ?? (member.nameOpening ? member.handle : '(no display name)');
  const sealedOnly = member.username === null && member.nameOpening ? member.nameOpening : null;
  return {
    title: invCopy.participants.memberWithheldTitle(shownName, member.isOrganizer, member.isCoOrganizer),
    fields: withheldParticipantRecord(member.sealed).fields.filter((f) => !(sealedOnly && f.label === 'data.inv.field.username')).map((f) => {
      if (f.label === SEALED_NAME_LABEL && sealedOnly) {
        return openable(enc(hiddenFromYou(SEALED_NAME_LABEL, 'data.inv.fieldNote.kept-only-sealed-their-app-seals-their-display-name'), 1), sealedOnly);
      }
      if (f.label === 'data.inv.field.username') {
        return enc(
          visible('data.inv.field.username',
            shownName,
            member.isOrganizer || member.isCoOrganizer
              ? 'data.inv.fieldNote.public-because-they-help-run-this-initiative': 'data.inv.fieldNote.public-because-they-have-posted-their-name-is',
          ),
          1,
        );
      }
      if (f.label === 'data.inv.field.member-id') {
        return visible('data.inv.field.member-id', member.handle, 'data.inv.fieldNote.the-short-random-tag-their-posts-carry-in-this');
      }
      if (f.label === 'data.inv.field.role') {
        return visible('data.inv.field.role', role, 'data.inv.fieldNote.who-helps-run-this-initiative-is-public');
      }
      if (f.label === ORGANIZING_LABELS[0] && member.level != null) {
        return othersOrganizingFields(member.level)[0]!;
      }
      if (f.label === 'data.inv.field.avatar-emblem') {
        return member.emblem
          ? enc(visible('data.inv.field.avatar-emblem', member.emblem, 'data.inv.fieldNote.a-leads-badge-carries-an-emblem-public-like'), 1)
          : notStored('data.inv.field.avatar-emblem', 'data.inv.fieldNote.they-have-not-set-one-only-the-organizer-and');
      }
      return f;
    }),
  };
}

// Whether a seat's membership is confirmed is shown only to its owner. Everyone else, the organizers
// included, sees it withheld.
function membershipField(confirmed: boolean, verificationMethod: string): DataField {
  const inPerson = verificationMethod === 'in_person';
  return visible(
    'data.inv.field.membership',
    inPerson
      ? confirmed ? 'data.inv.fieldValue.vouched-in-person' : 'data.inv.fieldValue.not-vouched-yet'
      : confirmed ? 'data.inv.fieldValue.workplace-access-verified' : 'data.inv.fieldValue.not-verified-yet',
    'data.inv.fieldNote.shown-only-to-you-nobody-else-including-the',
  );
}

// Group-wide joining records: the three joining settings, shown to everyone, and one-way fingerprints that
// stop a vouch or a join pass being used twice, or an account or email verifying twice. Weekly vouch
// counts per organizer go to the organizers and are withheld from members.
async function joiningFields(db: Pool, initiative: Initiative, isLead: boolean): Promise<DataField[]> {
  const inPerson = initiative.verificationMethod === 'in_person';
  const { rows: verifiedRows } = inPerson
    ? { rows: [{ count: '0' }] }
    : await db.query<{ count: string }>('select count(*) as count from confirmed_identities where initiative_id = $1', [initiative.id]);
  const hasVerified = Number(verifiedRows[0]?.count ?? '0') > 0;
  const shown = inPerson || initiative.codeIsEnough || initiative.codeJoinPaused || initiative.postingConfirmedOnly || hasVerified;
  if (!shown) return [];
  const fields: DataField[] = [
    enc(visible('data.inv.field.let-people-join-with-the-code-alone', yesNo(initiative.codeIsEnough),
      'data.inv.fieldNote.whether-people-can-join-with-the-code-alone'), 1),
    enc(visible('data.inv.field.pause-joining-with-the-code-alone', yesNo(initiative.codeJoinPaused)), 1),
    enc(visible(inPerson ? 'data.inv.field.only-vouched-members-can-post' : 'data.inv.field.only-verified-members-can-post',
      yesNo(initiative.postingConfirmedOnly)), 1),
  ];
  if (inPerson) {
    fields.push(
      enc(hiddenFromYou('data.inv.field.vouch-signing-keys', 'data.inv.fieldNote.encrypted-destroyed-when-the-initiative-closes'), 1),
      oneWay('data.inv.field.used-vouches-and-join-passes', 'data.inv.fieldNote.fingerprints-that-stop-either-one-being-used'),
    );
    if (isLead) {
      const { rows } = await db.query<{ week: number; handle: string; count: number }>(
        `select w.week, p.handle, w.count
           from vouch_lead_weekly w join participants p on p.id = w.participant_id
          where w.initiative_id = $1 and w.week between $2 and $3 and w.count > 0
          order by w.week desc, p.handle`,
        [initiative.id, oldestKeptWeek(), currentEpoch()],
      );
      if (rows.length === 0) {
        fields.push(notStored('data.inv.field.vouches-each-week', 'data.inv.fieldNote.how-many-people-each-member-of-the-organizing'));
      } else {
        const byWeek = new Map<number, string[]>();
        for (const r of rows) {
          const list = byWeek.get(r.week) ?? [];
          list.push(`@${r.handle} ${r.count}`);
          byWeek.set(r.week, list);
        }
        const value = [...byWeek.entries()]
          .map(([week, list]) => `${new Date(epochStartMs(week)).toISOString().slice(0, 10)}: ${list.join(', ')}`)
          .join(' · ');
        fields.push(visible('data.inv.field.vouches-each-week', value, 'data.inv.fieldNote.how-many-people-each-member-of-the-organizing'));
      }
    } else {
      fields.push(hiddenFromYou('data.inv.field.vouches-each-week', 'data.inv.fieldNote.how-many-people-each-member-of-the-organizing'));
    }
  } else if (initiative.codeIsEnough || hasVerified) {
    fields.push(keyedOneWay('data.inv.field.work-accounts-and-emails-that-verified-a', 'data.inv.fieldNote.fingerprints-that-stop-one-account-or-email'));
  }
  return fields;
}

// A member's own stepping-forward level and area are shown to them. On others' records a level shows only
// if this viewer may see it, as of the five-minute step, and an area never does. An in-person verification
// mark shows only in the main organizer's member list.
const LADDER_VALUE: Record<LadderLevel, string> = {
  0: 'data.inv.fieldValue.ladder-private',
  1: 'data.inv.fieldValue.ladder-open-to-an-in-person-talk',
  2: 'data.inv.fieldValue.ladder-fine-for-the-group-to-know',
  3: 'data.inv.fieldValue.ladder-ready-to-put-a-name-on-something-public',
};
const ORGANIZING_LABELS = [
  'data.inv.field.stepping-forward-level',
  'data.inv.field.when-the-level-last-changed',
  'data.inv.field.level-shown-before-the-last-change',
  'data.inv.field.area',
  'data.inv.field.when-the-area-last-changed',
  'data.inv.field.area-counted-before-the-last-change',
  'data.inv.field.identity-verified-in-person',
] as const;

// A member's display settings (language, light or dark, and theme) are shown only to their owner and
// withheld from everyone else, the organizers included.
const DISPLAY_LABELS = ['data.inv.field.app-language', 'data.inv.field.light-or-dark', 'data.inv.field.theme'] as const;

async function decryptDisplaySettings(decryptContent: DecryptContent, enc: Buffer | null): Promise<DisplaySettings | null> {
  if (!enc) return null;
  try {
    return parseDisplaySettings(await decryptContent(enc));
  } catch {
    return null;
  }
}

function ownDisplayFields(settings: DisplaySettings | null): DataField[] {
  if (!settings) return DISPLAY_LABELS.map((label) => notStored(label, 'data.inv.fieldNote.you-have-not-changed-this-while-signed-in'));
  const note = 'data.inv.fieldNote.your-own-choice-kept-so-it-applies-on';
  const own = (f: DataField): DataField => ({ ...enc(f, 1), deletedOnLeave: true });
  return [
    own(visible(DISPLAY_LABELS[0], notifyLanguageValue(settings.language), note)),
    own(visible(DISPLAY_LABELS[1], settings.mode === 'light' ? 'data.inv.fieldValue.light' : 'data.inv.fieldValue.dark', note)),
    own(visible(DISPLAY_LABELS[2], settings.theme, note)),
  ];
}

function othersDisplayFields(): DataField[] {
  return DISPLAY_LABELS.map((label) => enc(hiddenFromYou(label, 'data.inv.fieldNote.their-own-choice-stored-and-shown-only-to'), 1));
}

// A member's end-to-end keys: their public keys, which members' apps are served, and their private keys,
// which reach the server only after their device locks them with their password, recovery code or
// organizer key. Other members' records show the same generic rows for everyone.
const KEYS_LABEL = 'data.inv.field.end-to-end-keys';
const PUBLIC_KEY_LABEL = 'data.inv.field.public-key';
const SALT_LABEL = 'data.inv.field.random-value-used-with-the-password';
const SECOND_PUBLIC_LABEL = 'data.inv.field.second-public-key';
const SECOND_LOCKED_LABEL = 'data.inv.field.second-private-key-locked';
const SESSION_UNLOCK_LABEL = 'data.inv.field.session-unlock-values';
// A display name can be held sealed with the group key, sealed to the member's own key, and as a one-way
// hash that members' apps check a sealed name against. All three are kept under the content key as well.
const SEALED_NAME_LABEL = 'data.inv.field.username-sealed-with-the-group-key';
const SELF_NAME_LABEL = 'data.inv.field.username-sealed-to-the-members-own-key';
const NAME_HASH_LABEL = 'data.inv.field.username-hash';
// The organizing team's key check: a team member's signing key, its public half shown and its private half
// locked under their own key, the team's confirmation of a member's new key, withheld on every record, and
// whether a member's app can write to the team yet.
const SIGN_KEY_LABEL = 'data.inv.field.signing-key-for-the-team-check';
const SIGN_LOCKED_LABEL = 'data.inv.field.signing-key-locked';
const KEY_CONFIRMED_LABEL = 'data.inv.field.key-confirmed-by-the-organizing-team';
const CAN_WRITE_LABEL = 'data.inv.field.can-write-to-the-organizing-team-yet';

function ownPrivateKeyNote(row: { locked_by_password: boolean; locked_by_recovery: boolean; locked_by_organizer_key: boolean }): Copy | null {
  const { locked_by_password: byPassword, locked_by_recovery: byRecovery, locked_by_organizer_key: byKey } = row;
  if (byPassword && byRecovery && !byKey) return 'data.inv.fieldNote.your-private-key-locked-by-your-password-and-recovery-code';
  if (byKey && !byPassword && !byRecovery) return 'data.inv.fieldNote.your-private-key-kept-with-your-organizer-key';
  if (byKey && byPassword && byRecovery) return 'data.inv.fieldNote.your-private-key-locked-by-all';
  if (byPassword && !byRecovery && !byKey) return 'data.inv.fieldNote.your-private-key-locked-by-your-password';
  if (!byPassword && !byRecovery && !byKey) return null;
  return 'data.inv.fieldNote.your-private-key-stored-locked';
}

type OwnKeyRow = {
  public_key: string | null;
  password_salt: string | null;
  locked_by_password: boolean;
  locked_by_recovery: boolean;
  locked_by_organizer_key: boolean;
  has_second_half: boolean;
  has_username_sealed: boolean;
  has_username_self: boolean;
  has_username_hash: boolean;
  sign_public_key: string | null;
  has_sign_locked: boolean;
  has_key_confirmed: boolean; team_can_write_enc: Buffer | null;
};

function withAreaNames(areas: InitiativeArea[], field: DataField): DataField {
  if (!areas.some((a) => a.nameSealed)) return field;
  const parts: Array<{ text: string } | SealedOpening> = [];
  areas.forEach((a, i) => {
    if (i > 0) parts.push({ text: ', ' });
    parts.push(a.nameSealed ? { form: 'text', sealed: a.name, purpose: 'area-name', channel: 'all' } : { text: a.name });
    if (a.estimate != null) parts.push({ text: ` (~${a.estimate})` });
  });
  return openable(field, { form: 'parts', parts });
}

function usernameRow(readable: string | null, hasHash: boolean, shown: () => DataField, notChosen: Copy): DataField[] {
  if (readable !== null) return [enc(shown(), 1)];
  if (hasHash) return [];
  return [enc(notStored('data.inv.field.username', notChosen), 1)];
}

async function ownNameOpening(
  row: { handle: string; username_sealed: Buffer | null; username_hash_enc: Buffer | null },
  decryptContent: DecryptContent,
): Promise<SealedOpening | null> {
  if (!row.username_sealed || !row.username_hash_enc) return null;
  const [sealed, hash] = await Promise.all([decryptContent(row.username_sealed).catch(() => null), decryptContent(row.username_hash_enc).catch(() => null)]);
  return sealed && hash ? { form: 'name', handle: row.handle, sealed, hash } : null;
}

async function memberNameField(
  label: string,
  readableEnc: Buffer | null,
  person: { handle: string; username_sealed: Buffer | null; username_hash_enc: Buffer | null },
  decryptContent: DecryptContent,
): Promise<DataField> {
  const readable = await decryptName(decryptContent, readableEnc);
  const field = enc(visible(label, readable ?? person.handle), 1);
  if (readable !== null) return field;
  const opening = await ownNameOpening(person, decryptContent);
  return opening ? openable(field, opening) : field;
}

async function ownCanWrite(row: { team_can_write_enc: Buffer | null }, decryptContent: DecryptContent): Promise<boolean | null> {
  if (!row.team_can_write_enc) return null;
  return parseTeamCanWrite(await decryptContent(row.team_can_write_enc).catch(() => null));
}

function ownKeyFields(row: OwnKeyRow, isOrganizer: boolean, ownName: SealedOpening | null = null, canWrite: boolean | null = null): DataField[] {
  const leaves = (f: DataField): DataField => (isOrganizer ? f : { ...f, deletedOnLeave: true });
  return [
    ...ownKeyPairFields(row, isOrganizer),
    row.has_username_sealed
      ? (() => {
          const field = leaves(enc(hiddenFromYou(SEALED_NAME_LABEL, 'data.inv.fieldNote.your-display-name-sealed-on-your-phone-with-the'), 1));
          return ownName ? openable(field, ownName) : field;
        })()
      : notStored(SEALED_NAME_LABEL, 'data.inv.fieldNote.sealed-on-your-phone-once-your-app-holds-the'),
    row.has_username_self
      ? leaves(enc(oneWay(SELF_NAME_LABEL, 'data.inv.fieldNote.your-display-name-sealed-on-your-phone-to-your'), 1))
      : notStored(SELF_NAME_LABEL, 'data.inv.fieldNote.none-is-stored-with-your-account-yet'),
    row.has_username_hash
      ? leaves(enc(oneWay(NAME_HASH_LABEL, 'data.inv.fieldNote.a-one-way-hash-of-your-display-name-kept-under'), 1))
      : notStored(NAME_HASH_LABEL),
    row.sign_public_key
      ? leaves(visible(SIGN_KEY_LABEL, row.sign_public_key, 'data.inv.fieldNote.its-public-half-which-members-apps-check-the'))
      : notStored(SIGN_KEY_LABEL),
    row.has_sign_locked
      ? leaves(oneWay(SIGN_LOCKED_LABEL, 'data.inv.fieldNote.locked-under-your-own-key-so-only-your-device'))
      : notStored(SIGN_LOCKED_LABEL),
    row.has_key_confirmed
      ? leaves(enc(hiddenFromYou(KEY_CONFIRMED_LABEL, 'data.inv.fieldNote.someone-on-the-organizing-team-compared-words-with-you'), 1))
      : notStored(KEY_CONFIRMED_LABEL, 'data.inv.fieldNote.set-when-someone-on-the-organizing-team-compares-words'),
    canWrite === null
      ? notStored(CAN_WRITE_LABEL, 'data.inv.fieldNote.reported-by-your-app-once-it-has-read-the')
      : leaves(enc(visible(CAN_WRITE_LABEL, canWrite ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no', 'data.inv.fieldNote.reported-by-your-app-without-when-the-organizer'), 1)),
  ];
}

function ownKeyPairFields(row: OwnKeyRow, isOrganizer: boolean): DataField[] {
  const leaves = (f: DataField): DataField => (isOrganizer ? f : { ...f, deletedOnLeave: true });
  const privateNote = ownPrivateKeyNote(row);
  return [
    row.public_key
      ? leaves(hiddenFromYou(PUBLIC_KEY_LABEL, 'data.inv.fieldNote.the-public-half-of-your-key-pair-members-apps'))
      : notStored(PUBLIC_KEY_LABEL, 'data.inv.fieldNote.none-is-stored-with-your-account-key'),
    row.public_key
      ? privateNote
        ? leaves(oneWay(KEYS_LABEL, privateNote))
        : notStored(KEYS_LABEL, 'data.inv.fieldNote.no-locked-copy-of-your-private-key-is-stored')
      : notStored(KEYS_LABEL, 'data.inv.fieldNote.none-is-stored-with-your-account-key'),
    ...(row.has_second_half
      ? [
          leaves(hiddenFromYou(SECOND_PUBLIC_LABEL, 'data.inv.fieldNote.it-works-beside-your-first-one-what-members-apps-seal')),
          leaves(oneWay(SECOND_LOCKED_LABEL, 'data.inv.fieldNote.locked-on-your-device-in-the-same-ways-as-your-private-key')),
        ]
      : []),
    row.password_salt
      ? { ...hiddenFromYou(SALT_LABEL, 'data.inv.fieldNote.your-device-uses-it-with-your-password-to'), deletedOnLeave: true }
      : isOrganizer
        ? notStored(SALT_LABEL, 'data.inv.fieldNote.you-sign-in-with-your-organizer-key-not-a')
        : notStored(SALT_LABEL, 'data.inv.fieldNote.none-is-stored-with-your-account-value'),
  ];
}

function othersKeyFields(secondHalves: boolean, teamView = false, nameOpening: SealedOpening | null = null): DataField[] {
  return [
    hiddenFromYou(PUBLIC_KEY_LABEL, 'data.inv.fieldNote.each-members-public-key-members-apps-use-it'),
    oneWay(KEYS_LABEL, 'data.inv.fieldNote.every-members-keys-are-stored-locked-only-that'),
    ...(secondHalves
      ? [
          hiddenFromYou(SECOND_PUBLIC_LABEL, 'data.inv.fieldNote.each-members-second-public-key-members-apps-use-it'),
          oneWay(SECOND_LOCKED_LABEL, 'data.inv.fieldNote.every-members-keys-are-stored-locked-only-that'),
        ]
      : []),
    hiddenFromYou(SALT_LABEL, 'data.inv.fieldNote.each-members-device-uses-its-own-with-their'),
    nameOpening
      ? openable(enc(hiddenFromYou(SEALED_NAME_LABEL, 'data.inv.fieldNote.kept-only-sealed-their-app-seals-their-display-name'), 1), nameOpening)
      : enc(hiddenFromYou(SEALED_NAME_LABEL, 'data.inv.fieldNote.each-members-display-name-sealed-on-their-phone-with'), 1),
    enc(oneWay(SELF_NAME_LABEL, 'data.inv.fieldNote.each-members-display-name-sealed-to-their-own-key'), 1),
    enc(oneWay(NAME_HASH_LABEL, 'data.inv.fieldNote.a-one-way-hash-of-each-members-display-name-kept'), 1),
    visible(SIGN_KEY_LABEL, 'data.inv.fieldValue.organizer-co-organizer-shown'),
    oneWay(SIGN_LOCKED_LABEL, 'data.inv.fieldNote.every-members-keys-are-stored-locked-only-that'),
    enc(hiddenFromYou(KEY_CONFIRMED_LABEL, 'data.inv.fieldNote.kept-for-a-member-whose-new-key-the-organizing'), 1),
    teamView
      ? enc(visible(CAN_WRITE_LABEL, 'data.inv.fieldValue.shown-in-each-members-conversation', 'data.inv.fieldNote.each-members-app-reports-whether-it-can-write'), 1)
      : enc(hiddenFromYou(CAN_WRITE_LABEL, 'data.inv.fieldNote.each-members-app-reports-whether-it-can-write'), 1),
  ];
}

async function decryptOrganizingMeta(decryptContent: DecryptContent, enc: Buffer | null): Promise<OrganizingMeta | null> {
  if (!enc) return null;
  try {
    const parsed = JSON.parse(await decryptContent(enc)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as OrganizingMeta) : null;
  } catch {
    return null;
  }
}

function areaField(label: Copy, areas: InitiativeArea[], id: string | null | undefined, note: Copy): DataField {
  const field = visible(label, areaValue(areas, id), note);
  const area = id ? areas.find((a) => a.id === id) : undefined;
  return area?.nameSealed ? openable(field, { form: 'text', sealed: area.name, purpose: 'area-name', channel: 'all' }) : field;
}

function areaValue(areas: InitiativeArea[], id: string | null | undefined): Copy {
  if (!id) return 'data.inv.fieldValue.no-area';
  const place = areas.findIndex((a) => a.id === id);
  const area = areas[place];
  if (!area) return 'data.inv.fieldValue.no-area';
  return area.nameSealed ? { key: 'data.inv.fieldValue.area-in-place', params: { place: place + 1 } } : area.name;
}

function ownOrganizingFields(meta: OrganizingMeta | null, areas: InitiativeArea[]): DataField[] {
  const own = (f: DataField): DataField => (f.present ? { ...enc(f, 1), deletedOnLeave: true } : f);
  const level = meta && isLadderLevel(meta.level) ? meta.level : null;
  const previous = meta && isLadderLevel(meta.previousLevel) ? meta.previousLevel : null;
  return [
    own(level !== null
      ? visible(ORGANIZING_LABELS[0], LADDER_VALUE[level], 'data.inv.fieldNote.your-own-choice-levels-2-and-3-show-your')
      : notStored(ORGANIZING_LABELS[0], 'data.inv.fieldNote.you-have-not-chosen-a-level-so-you-are')),
    own(dateField(ORGANIZING_LABELS[1], meta?.levelChangedAt ? new Date(meta.levelChangedAt) : null)),
    own(previous !== null
      ? visible(ORGANIZING_LABELS[2], LADDER_VALUE[previous], 'data.inv.fieldNote.kept-so-a-raise-shows-at-the-next-five')
      : notStored(ORGANIZING_LABELS[2])),
    own(meta && meta.area !== undefined
      ? areaField(ORGANIZING_LABELS[3], areas, meta.area, 'data.inv.fieldNote.your-own-choice-nobody-is-shown-it-only')
      : notStored(ORGANIZING_LABELS[3], 'data.inv.fieldNote.you-have-not-chosen-an-area')),
    own(dateField(ORGANIZING_LABELS[4], meta?.areaChangedAt ? new Date(meta.areaChangedAt) : null)),
    own(meta && meta.previousArea !== undefined
      ? areaField(ORGANIZING_LABELS[5], areas, meta.previousArea, 'data.inv.fieldNote.kept-so-a-change-counts-at-the-next-five')
      : notStored(ORGANIZING_LABELS[5])),
    own(dateField(ORGANIZING_LABELS[6], meta?.verifiedAt ? new Date(meta.verifiedAt) : null, 'data.inv.fieldNote.marked-by-the-organizing-team-after-a-private')),
  ];
}

function othersOrganizingFields(shown: LadderLevel | null, verified: { at: string | undefined } | null = null): DataField[] {
  return [
    shown !== null
      ? enc(visible(ORGANIZING_LABELS[0], LADDER_VALUE[shown], 'data.inv.fieldNote.shown-because-they-chose-a-level-you-can'), 1)
      : enc(hiddenFromYou(ORGANIZING_LABELS[0], 'data.inv.fieldNote.stored-shown-only-when-they-chose-a-level'), 1),
    enc(hiddenFromYou(ORGANIZING_LABELS[1], 'data.inv.fieldNote.when-someone-else-changed-their-choice-is'), 1),
    enc(hiddenFromYou(ORGANIZING_LABELS[2], 'data.inv.fieldNote.when-someone-else-changed-their-choice-is'), 1),
    enc(hiddenFromYou(ORGANIZING_LABELS[3], 'data.inv.fieldNote.stored-and-counted-never-shown-to-anyone'), 1),
    enc(hiddenFromYou(ORGANIZING_LABELS[4], 'data.inv.fieldNote.when-someone-else-changed-their-choice-is'), 1),
    enc(hiddenFromYou(ORGANIZING_LABELS[5], 'data.inv.fieldNote.when-someone-else-changed-their-choice-is'), 1),
    verified
      ? enc(dateField(ORGANIZING_LABELS[6], verified.at ? new Date(verified.at) : null, 'data.inv.fieldNote.marked-by-the-organizing-team-after-a-private'), 1)
      : enc(hiddenFromYou(ORGANIZING_LABELS[6], 'data.inv.fieldNote.shown-in-the-app-only-to-the-organizing-team'), 1),
  ];
}

function visibleLevelFor(meta: OrganizingMeta | null, viewerIsLead: boolean, asOf: Date | null): LadderLevel | null {
  if (!meta) return null;
  const level = shownLevel(meta, asOf);
  return level >= 2 || (level === 1 && viewerIsLead) ? level : null;
}

function organizingAsOf(viewer: InventoryViewer): Date | null {
  return totalsAsOf(viewer.totalsWindowMs ?? 5 * 60 * 1000);
}

async function areasFor(db: Pool, initiativeId: string, decryptContent: DecryptContent): Promise<InitiativeArea[]> {
  return (await readInitiativeAreas(db, initiativeId, { unwrapDek: (_ref: string, enc: Buffer) => decryptContent(enc) })) ?? [];
}

// Group-wide organizing records, shown to every member: a running structure test, the areas and their
// estimates, the Coverage building, and one count of organizing conversations per week, never by whom.
async function groupOrganizingFields(db: Pool, initiativeId: string, decryptContent: DecryptContent): Promise<DataField[]> {
  const test = await readMajorityTest(db, { unwrapDek: (_ref: string, enc: Buffer) => decryptContent(enc) }, initiativeId);
  const settings = await readInitiativeAreaSettings(db, initiativeId, { unwrapDek: (_ref: string, enc: Buffer) => decryptContent(enc) });
  const areas = settings?.areas ?? [];
  const building = settings?.building ?? null;
  const { rows: weeks } = await db.query<{ week: number; count: number }>(
    'select week, count from organizing_conversations_weekly where initiative_id = $1 order by week desc',
    [initiativeId],
  );
  return [
    test
      ? (() => {
          const field = enc(
            visible(
              'data.inv.field.majority-test',
              test.actionSealed
                ? { key: 'data.inv.fieldValue.majority-test-running-sealed', params: { date: test.date, target: test.targetPct, size: test.workforceSize } }
                : { key: 'data.inv.fieldValue.majority-test-running', params: { action: test.action, date: test.date, target: test.targetPct, size: test.workforceSize } },
              'data.inv.fieldNote.the-running-majority-test-what-the-group',
            ),
            1,
          );
          return test.actionSealed
            ? openable(field, {
                form: 'copy', key: 'data.inv.fieldValue.majority-test-running', params: { date: test.date, target: test.targetPct, size: test.workforceSize },
                sealedParams: { action: { form: 'text', sealed: test.action, purpose: 'test-action', channel: 'all', binding: { author: '', parent: '', place: eventPlace('test', test.date) } } },
              })
            : field;
        })()
      : notStored('data.inv.field.majority-test', 'data.inv.fieldNote.no-majority-test-is-running'),
    areas.length > 0
      ? withAreaNames(areas, enc(
          visible(
            'data.inv.field.areas',
            areas.map((a, i) => {
              const name = a.nameSealed ? String(i + 1) : a.name;
              return a.estimate != null ? `${name} (~${a.estimate})` : name;
            }).join(', '),
            areas.some((a) => a.nameSealed)
              ? 'data.inv.fieldNote.the-areas-the-organizing-team-defined-their'
              : 'data.inv.fieldNote.the-areas-the-organizing-team-defined-each',
          ),
          1,
        ))
      : notStored('data.inv.field.areas', 'data.inv.fieldNote.the-organizing-team-has-not-defined-any'),
    building
      ? enc(
          visible(
            'data.inv.field.coverage-building',
            building === 'office' ? 'data.inv.fieldValue.coverage-office' : 'data.inv.fieldValue.coverage-factory',
            'data.inv.fieldNote.the-building-the-coverage-card-draws-the',
          ),
          1,
        )
      : notStored('data.inv.field.coverage-building', 'data.inv.fieldNote.the-organizing-team-has-not-picked-a'),
    weeks.length > 0
      ? visible(
          'data.inv.field.organizing-conversations-each-week',
          weeks.map((w) => `${new Date(epochStartMs(w.week)).toISOString().slice(0, 10)}: ${w.count}`).join(' · '),
          'data.inv.fieldNote.one-number-per-week-never-by-whom-or',
        )
      : notStored('data.inv.field.organizing-conversations-each-week', 'data.inv.fieldNote.one-number-per-week-never-by-whom-or'),
  ];
}

interface TeamMessageRow {
  author_id: string | null;
  owner_id: string | null;
  body_enc: Buffer;
  body_sealed: boolean;
  meeting_enc: Buffer | null;
  trust_share_enc: Buffer | null;
  created_at: Date;
  edited_at: Date | null;
  answered_at: Date | null;
  author_handle: string;
  author_username_enc: Buffer | null;
  author_username_sealed: Buffer | null;
  author_username_hash_enc: Buffer | null;
  member_handle: string;
  member_username_enc: Buffer | null;
  member_username_sealed: Buffer | null;
  member_username_hash_enc: Buffer | null;
  franking_tag_enc: Buffer | null;
}

function teamSealedNote(history: boolean, team: boolean): string {
  if (team) {
    return history
      ? 'data.inv.fieldNote.written-before-sealing-sealed-later-for-the-member-and-the-team'
      : 'data.inv.fieldNote.sealed-on-the-writers-device-for-the-member-and-the-team';
  }
  return history
    ? 'data.inv.fieldNote.written-before-sealing-sealed-later-for-you-and-the-team'
    : 'data.inv.fieldNote.sealed-on-the-writers-device-for-you-and-the-team';
}

// The conversation with the organizing team. A member sees every message of their own and is told that
// others exist. The organizers see every message of every member's conversation, each naming the member. A
// message sealed in a browser is not quoted, only handed to the reader's app to open.
async function pageTeamThread(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const team = viewer.isLead;
  if (!team && !viewer.participantId) return { records: [], hasMore: false, cursor: null };
  const { rows: page0 } = await db.query<{
    author_id: string | null; member_link: string; body_enc: Buffer; body_sealed: boolean;
    meeting_enc: Buffer | null; trust_share_enc: Buffer | null; created_at: Date; edited_at: Date | null; answered_at: Date | null;
    franking_tag_enc: Buffer | null; content_dek_ref: string;
  }>(
    `select m.author_id, m.member_link, m.body_enc, m.body_sealed, m.meeting_enc, m.trust_share_enc, m.created_at,
            m.edited_at, m.answered_at, m.franking_tag_enc, i.content_dek_ref
       from team_messages m join initiatives i on i.id = m.initiative_id
      where m.initiative_id = $1 ${team ? '' : 'and m.member_link = $4'}
      order by ${team ? 'm.member_link, ' : ''}m.created_at, m.id limit $2 offset $3`,
    team
      ? [initiativeId, opts.limit + 1, offset]
      : [initiativeId, opts.limit + 1, offset, await teamThreadLink(db, km, viewer.participantId!)],
  );
  const owners = page0.length ? await teamThreadOwners(db, km, initiativeId, page0[0]!.content_dek_ref, page0) : new Map<string, string>();
  const ownerOf = (r: { member_link: string }) => owners.get(r.member_link) ?? null;
  const ids = [...new Set(page0.flatMap((r) => [ownerOf(r), r.author_id]).filter((id): id is string => id !== null))];
  const { rows: people } = await db.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
    'select id, handle, username_enc, username_sealed, username_hash_enc from participants where id = any($1::uuid[])',
    [ids],
  );
  const byId = new Map(people.map((p) => [p.id, p]));
  const rows: TeamMessageRow[] = page0.flatMap((r) => {
    const owner = ownerOf(r);
    const member = byId.get(owner ?? '');
    const author = byId.get(r.author_id ?? owner ?? '');
    if (!member || !author) return [];
    return [{
      author_id: r.author_id ?? owner, owner_id: owner, body_enc: r.body_enc, body_sealed: r.body_sealed, meeting_enc: r.meeting_enc,
      trust_share_enc: r.trust_share_enc, created_at: r.created_at, edited_at: r.edited_at, answered_at: r.answered_at,
      franking_tag_enc: r.franking_tag_enc,
      author_handle: author.handle, author_username_enc: author.username_enc, author_username_sealed: author.username_sealed,
      author_username_hash_enc: author.username_hash_enc, member_handle: member.handle, member_username_enc: member.username_enc,
      member_username_sealed: member.username_sealed, member_username_hash_enc: member.username_hash_enc,
    }];
  });
  const hasMore = page0.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  return {
    records: await Promise.all(page.map((r) => teamMessageRecord(r, team, viewer.participantId, decryptContent))),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

async function teamMessageRecord(r: TeamMessageRow, team: boolean, viewerParticipantId: string | null, decryptContent: DecryptContent): Promise<DataRecord> {
  const frankingTag = r.franking_tag_enc ? await decryptContent(r.franking_tag_enc).catch(() => '') : null;
  const author = { handle: r.author_handle, username_sealed: r.author_username_sealed, username_hash_enc: r.author_username_hash_enc };
  const mine = team ? r.author_id === viewerParticipantId : r.author_id === r.owner_id;
  const from = mine
    ? visible('data.inv.field.from', 'data.inv.fieldValue.you')
    : await memberNameField('data.inv.field.from', r.author_username_enc, author, decryptContent);
  return {
    title: invCopy.titles.message(
      mine ? invCopy.titles.who.you : `@${r.author_handle}`,
      r.meeting_enc ? invCopy.titles.kind.meetingInvitation : invCopy.titles.kind.message,
      r.created_at.toISOString(),
    ),
    fields: [
      ...(team
        ? [await memberNameField('data.inv.field.member', r.member_username_enc, { handle: r.member_handle, username_sealed: r.member_username_sealed, username_hash_enc: r.member_username_hash_enc }, decryptContent)]
        : []),
      from,
      r.body_sealed
        ? await (async () => {
            const converted = frankingTag !== null;
            const field = enc(hiddenFromYou('data.inv.field.message', teamSealedNote(converted, team)), 1);
            const sealed = await decryptContent(r.body_enc).catch(() => null);
            return sealed
              ? openable(field, {
                  form: 'team', sealed, thread: r.member_handle, author: r.author_handle,
                  ...(team ? { side: 'team' as const } : {}),
                  ...(converted ? { history: r.created_at.toISOString(), frankingTag } : {}),
                })
              : field;
          })()
        : enc(visible('data.inv.field.message', await decryptContent(r.body_enc).catch(() => 'data.inv.fieldValue.unavailable')), 1),
      ...(r.franking_tag_enc !== null ? [enc(hiddenFromYou('data.inv.field.check-of-its-words', 'data.inv.fieldNote.made-on-a-device-of-the-organizing-team-when'), 1)] : []),
      dateField('data.inv.field.sent', r.created_at),
      dateField('data.inv.field.when-this-was-last-edited', r.edited_at),
      ...(r.meeting_enc
        ? await meetingFields(r.meeting_enc, decryptContent, {
            thread: r.member_handle, author: r.author_handle, team,
            ...(frankingTag !== null ? { history: r.created_at.toISOString() } : {}),
          })
        : []),
      ...(r.meeting_enc
        ? [team
            ? dateField('data.inv.field.when-the-member-last-answered', r.answered_at, 'data.inv.fieldNote.kept-so-a-new-or-changed-answer-shows-this-conversation')
            : dateField('data.inv.field.when-you-last-answered', r.answered_at, 'data.inv.fieldNote.kept-so-a-new-or-changed-answer-shows')]
        : []),
      ...(r.trust_share_enc ? [enc(visible('data.inv.field.shared-trust-count', await trustShareValue(r.trust_share_enc, decryptContent)), 1)] : []),
    ],
    ...(team ? {} : { deletedOnLeave: true }),
  };
}

async function trustShareValue(shareEnc: Buffer, decryptContent: DecryptContent): Promise<string> {
  const raw = await decryptContent(shareEnc).catch(() => null);
  return raw ? String((JSON.parse(raw) as { count: number }).count) : 'data.inv.fieldValue.unavailable';
}

// For pages that name a post without listing it, a sealed post's text is handed to the viewer's app to
// open only if the post is not withheld and the viewer reads its channel now.
interface StoredPostOpening {
  opening: (SealedOpening & { form: 'text' }) | null;
  note: Copy;
  history: { history?: string };
  optionTags: string[] | null;
}
async function storedPostOpening(
  row: { meta_enc: Buffer | null; author_type: string; author_handle: string | null; reply_to_post_id: string | null; audience: PostAudience; withheld_at: Date | null; created_at: Date },
  purpose: 'post' | 'poll-question',
  sealedEnc: Buffer | null,
  decryptContent: DecryptContent,
  viewer: InventoryViewer,
): Promise<StoredPostOpening> {
  const meta = await storedPostMeta(row.meta_enc, decryptContent);
  const historySealed = meta?.textSealed === true && meta.historySealed === true;
  const history = historySealed ? { history: new Date(row.created_at).toISOString() } : {};
  const closed = { opening: null, note: sealedPostNote(row.audience, historySealed), history, optionTags: null };
  if (row.withheld_at !== null || !sealedEnc || !meta) return closed;
  if (!readsChannelNow(viewer, row.audience)) return closed;
  const sealed = await decryptContent(sealedEnc).catch(() => null);
  if (!sealed) return closed;
  const authorKey = typeof meta.authorKey === 'string' ? meta.authorKey : null;
  if (row.author_type !== 'organizer' && (!row.author_handle || (!authorKey && !historySealed))) return closed;
  const marker = (v: unknown) => (typeof v === 'string' ? v : null);
  const record = purpose === 'post' && !historySealed
    ? recordWords({ strikeEvent: marker(meta.strikeEvent), meetingEvent: marker(meta.meetingEvent), testEvent: marker(meta.testEvent) })
    : null;
  return {
    ...closed,
    opening: {
      form: 'text',
      sealed,
      purpose: record?.purpose ?? purpose,
      channel: channelOf(row.audience),
      binding: {
        author: sealedAuthor({ authorType: row.author_type, authorHandle: row.author_handle, authorKey }),
        parent: purpose === 'post' ? row.reply_to_post_id : null,
        place: record?.place ?? '',
        ...history,
      },
      frankingTag: typeof meta.frankingTag === 'string' ? meta.frankingTag : '',
    },
    optionTags: historySealed && Array.isArray(meta.optionTags) ? meta.optionTags.filter((t): t is string => typeof t === 'string') : null,
  };
}

async function storedPostMeta(
  metaEnc: Buffer | null,
  decryptContent: DecryptContent,
): Promise<{ authorKey?: unknown; frankingTag?: unknown; textSealed?: unknown; historySealed?: unknown; optionTags?: unknown; strikeEvent?: unknown; meetingEvent?: unknown; testEvent?: unknown } | null> {
  if (!metaEnc) return null;
  const raw = await decryptContent(metaEnc).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}
const POST_AUTHOR_COLUMNS = 'p.author_type, a.handle as author_handle, p.reply_to_post_id, p.audience, p.created_at';

function readsChannelNow(viewer: InventoryViewer, audience: PostAudience | 'all' | 'verified'): boolean {
  if (audience === 'verified') return viewer.role === 'organizer' || viewer.verifiedChat === 'reader';
  if (audience === 'leads') return viewer.role === 'organizer' || viewer.isLead === true;
  return true;
}

async function pollIsSealed(metaEnc: Buffer | null, decryptContent: DecryptContent): Promise<boolean> {
  if (!metaEnc) return false;
  const raw = await decryptContent(metaEnc).catch(() => null);
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { textSealed?: unknown }).textSealed === true;
  } catch {
    return false;
  }
}

async function meetingFields(
  meetingEnc: Buffer,
  decryptContent: DecryptContent,
  at: { thread: string; author: string; history?: string; team?: boolean },
): Promise<DataField[]> {
  const raw = await decryptContent(meetingEnc).catch(() => null);
  const m = raw ? (JSON.parse(raw) as { at: string; mode: 'in_person' | 'virtual'; where: string; whereSealed?: true; rsvp: 'yes' | 'no' | null; heldAt: string | null }) : null;
  if (!m) return [enc(visible('data.inv.field.meeting', 'data.inv.fieldValue.unavailable'), 1)];
  return [
    enc(visible('data.inv.field.meeting-time', new Date(m.at).toISOString()), 1),
    enc(visible('data.inv.field.in-person-or-virtual', m.mode === 'virtual' ? 'data.inv.fieldValue.meeting-virtual' : 'data.inv.fieldValue.meeting-in-person'), 1),
    m.whereSealed
      ? openable(enc(hiddenFromYou('data.inv.field.where-or-the-link', teamSealedNote(at.history !== undefined, at.team === true)), 1), {
          form: 'team', sealed: m.where, thread: at.thread, author: at.author, purpose: 'meeting-details',
          ...(at.team ? { side: 'team' as const } : {}),
          ...(at.history !== undefined ? { history: at.history } : { at: m.at }),
        })
      : enc(visible('data.inv.field.where-or-the-link', m.where), 1),
    enc(
      visible(
        at.team ? 'data.inv.field.the-members-answer' : 'data.inv.field.your-answer',
        m.rsvp === 'yes' ? 'data.inv.fieldValue.meeting-can-come' : m.rsvp === 'no' ? 'data.inv.fieldValue.meeting-cannot-come' : 'data.inv.fieldValue.meeting-no-answer',
        at.team ? 'data.inv.fieldNote.their-answer-is-shown-to-them-and-the-organizing' : 'data.inv.fieldNote.your-answer-is-shown-to-you-and-the-organizing',
      ),
      1,
    ),
    encIfPresent(dateField('data.inv.field.marked-as-held', m.heldAt ? new Date(m.heldAt) : null, 'data.inv.fieldNote.a-meeting-marked-held-counts-as-one'), 1),
  ];
}

async function buildTeamThreadCategory(db: Pool, initiativeId: string, viewer: InventoryViewer, decryptContent: DecryptContent, km: ContentDecryptor): Promise<DataCategory> {
  const page = await pageTeamThread(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent, km);
  const others: DataRecord = {
    fields: [hiddenFromYou('data.inv.field.other-members-conversations-with-the-team', 'data.inv.fieldNote.only-that-member-and-the-organizing-team-can')],
  };
  const { rows: waiting } = viewer.participantId
    ? await db.query<{ n: number }>('select count(*)::int as n from member_notice_routes where participant_id = $1', [viewer.participantId])
    : { rows: [{ n: 0 }] };
  const notices: DataRecord = {
    fields: [
      visible('data.inv.field.notices-waiting-to-be-sent', String(waiting[0]?.n ?? 0), 'data.inv.fieldNote.kept-only-until-you-are-told-the-team-wrote'),
      hiddenFromYou('data.inv.field.other-members-notices-waiting', 'data.inv.fieldNote.kept-only-until-each-member-is-told'),
    ],
  };
  return {
    key: 'team_thread',
    title: invCopy.teamThread.title,
    description: viewer.isLead ? invCopy.teamThread.leadDescription : invCopy.teamThread.memberDescription,
    records: viewer.isLead ? [...page.records, notices] : [...page.records, others, notices],
    note: page.records.length === 0 ? invCopy.teamThread.emptyNote : undefined,
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// Someone you'd go to: the viewer's own nominations, each with the date it is deleted, and how many
// members named them, shown only from two up. Who named whom is kept only as encrypted pairs and keyed
// fingerprints, and is shown to no one here.
async function buildTrustCategory(db: Pool, initiativeId: string, contentDekRef: string, viewer: InventoryViewer, km: ContentDecryptor): Promise<DataCategory> {
  const decryptContent: DecryptContent = (buf) => km.unwrapDek(contentDekRef, buf);
  const records: DataRecord[] = [];
  let namedCount = 0;
  if (viewer.participantId) {
    const key = await trustKey(km, contentDekRef);
    const mine = memberDigest(key, viewer.participantId);
    const { rows } = await db.query<{ pair_enc: Buffer; created_at: Date; expires_at: Date }>(
      `select pair_enc, created_at, expires_at from trust_nominations
        where initiative_id = $1 and nominator_digest = $2 and expires_at > now() order by created_at desc`,
      [initiativeId, mine],
    );
    for (const r of rows) {
      const pair = JSON.parse(await decryptContent(r.pair_enc).catch(() => '{}')) as { nominee?: string };
      const { rows: who } = pair.nominee
        ? await db.query<{ handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
            'select handle, username_enc, username_sealed, username_hash_enc from participants where id = $1',
            [pair.nominee],
          )
        : { rows: [] };
      const named = who[0]
        ? await memberNameField('data.inv.field.you-named', who[0].username_enc, who[0], decryptContent)
        : enc(visible('data.inv.field.you-named', 'data.inv.fieldValue.unavailable'), 1);
      records.push({
        fields: [
          named,
          dateField('data.inv.field.named-on', r.created_at),
          dateField('data.inv.field.deleted-on', r.expires_at, 'data.inv.fieldNote.each-one-is-deleted-thirty-days-after-it'),
        ],
        deletedOnLeave: true,
        ...(who[0] ? { action: { kind: 'withdraw_trust' as const, handle: who[0].handle } } : {}),
      });
    }
    const live = await db.query<{ id: string }>('select id from participants where initiative_id = $1', [initiativeId]);
    const liveDigests = new Set(live.rows.map((r) => memberDigest(key, r.id)));
    const received = await db.query<{ nominator_digest: string }>(
      'select nominator_digest from trust_nominations where initiative_id = $1 and nominee_digest = $2 and expires_at > now()',
      [initiativeId, mine],
    );
    namedCount = received.rows.filter((r) => liveDigests.has(r.nominator_digest)).length;
  }
  records.push({
    fields: [
      visible('data.inv.field.members-who-named-you', namedCount >= 2 ? String(namedCount) : 'data.inv.fieldValue.fewer-than-two', 'data.inv.fieldNote.you-are-shown-the-number-only-from-two'),
      keyedOneWay('data.inv.field.who-named-you', 'data.inv.fieldNote.stored-only-as-encrypted-pairs-and-fingerprints'),
      keyedOneWay('data.inv.field.nominations-between-other-members', 'data.inv.fieldNote.stored-only-as-encrypted-pairs-and-fingerprints'),
    ],
  });
  return { key: 'trust', title: invCopy.trust.title, description: invCopy.trust.description, records };
}

function teamMuteReferenceField(ref: string | null, own: boolean): DataField {
  if (!own) {
    return hiddenFromYou('data.inv.field.team-mute-reference', 'data.inv.fieldNote.whether-our-team-muted-someone-else-and-on');
  }
  return ref
    ? visible('data.inv.field.team-mute-reference', ref, 'data.inv.fieldNote.the-case-our-team-muted-you-on-quote-it')
    : notStored('data.inv.field.team-mute-reference', 'data.inv.fieldNote.set-only-while-our-team-has-muted-you');
}

// The record a member sees for another member who is not named. It is the same for every unnamed member of
// the group, and nothing in it is about that member alone.
function withheldParticipantRecord(sealed: GroupSealed): DataRecord {
  return {
    title: invCopy.participants.anotherWithheldTitle,
    fields: [
      ...othersOrganizingFields(null),
      ...othersDisplayFields(),
      ...othersKeyFields(sealed.secondHalves),
      enc(hiddenFromYou('data.inv.field.username', 'data.inv.fieldNote.shown-to-you-on-the-participants-wall-once'), 1),
      hiddenFromYou('data.inv.field.member-id', 'data.inv.fieldNote.each-member-has-a-short-random-tag-for-this'),
      visible('data.inv.field.role','data.inv.fieldValue.organizer-co-organizer-shown','data.inv.fieldNote.whether-someone-helps-run-this-initiative-is',
      ),
      enc(visible('data.inv.field.avatar', 'data.inv.fieldValue.shown-on-the-wall', 'data.inv.fieldNote.every-members-chosen-placeholder-avatar-is'), 1),
      enc(visible('data.inv.field.avatar-emblem', 'data.inv.fieldValue.leads-only', 'data.inv.fieldNote.only-the-organizers-and-co-organizers-badges'), 1),
      hiddenFromYou('data.inv.field.co-organizer-removal-notice','data.inv.fieldNote.whether-they-are-still-waiting-to-be-told-a-co',
      ),
      othersMarkerField('data.inv.field.last-read-the-general-feed', OTHERS_READ_NOTE),
      othersMarkerField('data.inv.field.last-read-the-organizers-room', OTHERS_READ_NOTE),
      othersMarkerField('data.inv.field.last-read-the-support-chat', OTHERS_READ_NOTE),
      othersMarkerField('data.inv.field.last-read-the-conversation-with-the-team', OTHERS_READ_NOTE),
      ...othersTeamReadFields(),
      othersMarkerField('data.inv.field.last-read-the-verified-chat', OTHERS_READ_NOTE),
      othersMarkerField('data.inv.field.references-note-cleared-in-the-feed', OTHERS_REFS_NOTE),
      othersMarkerField('data.inv.field.references-note-cleared-in-the-room', OTHERS_REFS_NOTE),
      othersMarkerField('data.inv.field.references-note-cleared-in-the-verified-chat', OTHERS_REFS_NOTE),
      hiddenFromYou('data.inv.field.stopped-being-the-organizer', 'data.inv.fieldNote.whether-somebody-else-once-held-this-initiative'),
      hiddenFromYou('data.inv.field.reset-link-pending', 'data.inv.fieldNote.whether-somebody-else-is-recovering-their-own'),
      hiddenFromYou('data.inv.field.when-they-joined', 'data.inv.fieldNote.the-organizer-sees-a-coarse-bucket-you-see'),
      hiddenFromYou('data.inv.field.can-post-in-chat'),
      hiddenFromYou('data.inv.field.membership'),
      hiddenFromYou('data.inv.field.muted-by-the-team', 'data.inv.fieldNote.whether-a-platform-moderator-turned-off-their'),
      teamMuteReferenceField(null, false),
      hiddenFromYou('data.inv.field.checked-in', 'data.inv.fieldNote.whether-they-checked-in-at-the-strike-is'),
      enc(hiddenFromYou('data.inv.field.notification-preference-contact', 'data.inv.fieldNote.readable-only-by-the-notification-worker-while'), 2),
      keyedOneWay('data.inv.field.username-index','data.inv.fieldNote.a-one-way-hmac-of-their-display-name-stored-so',
      ),
      keyedOneWay('data.inv.field.username-sign-in-index', 'data.inv.fieldNote.a-one-way-hmac-of-a-hash-their-phone-makes-of-their-display'),
      notStored('data.inv.field.work-email', 'data.inv.fieldNote.never-stored-for-anyone-we-keep-only-the-one'),
      keyedOneWay('data.inv.field.identity-digest', 'data.inv.fieldNote.a-one-way-hmac-used-only-to-prevent-double-2'),
      passwordField('data.inv.field.password', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-the', sealed.passwords),
      oneWay('data.inv.field.recovery-code', 'data.inv.fieldNote.stored-only-as-a-one-way-argon2-hash-a-lost'),
      hiddenFromYou('data.inv.field.recovery-code-saved', 'data.inv.fieldNote.whether-somebody-else-saved-their-code-is'),
      enc(hiddenFromYou('data.inv.field.confirmed-18-or-older', 'data.inv.fieldNote.their-signup-age-attestation-is-stored-but'), 1),
      enc(hiddenFromYou('data.inv.field.confirmed-located-in-the-us', 'data.inv.fieldNote.their-signup-us-location-attestation-is-stored'), 1),
      enc(hiddenFromYou('data.inv.field.terms-accepted', 'data.inv.fieldNote.the-policy-version-they-accepted-at-signup-and'), 1),
    ],
  };
}

interface PostInventoryRow {
  id: string;
  type: string;
  content: string | null;
  text_sealed?: boolean;
  audience?: PostAudience;
  has_franking_tag?: boolean;
  franking_tag?: string | null;
  author_key?: string | null;
  history_sealed?: boolean;
  option_tags?: string[] | null;
  question: string | null;
  options: string[] | null;
  author_type: string;
  author_username: string | null;
  author_name_opening?: SealedOpening | null;
  author_handle: string | null;
  organizer_agreed: boolean;
  strike_event: string | null;
  meeting_event: string | null;
  test_event: string | null;
  automated: boolean;
  notify: boolean;
  closes_at: Date | null;
  frozen_result?: FrozenPollResult;
  poll_answers: PollAnswers | null;
  max_choices: number | null;
  author_participant_id: string | null;
  reply_to_post_id: string | null;
  mention_usernames: string[];
  actor_participant_id: string | null;
  actor_recorded: boolean;
  edited_at: string | null;
  edited_by_participant_id: string | null;
  editor_username: string | null;
  editor_is_organizer: boolean;
  organizer_participant_id: string | null;
  document_ref: { id: string; title: string; titleSealed?: true } | null;
  author_lead: boolean | null;
  threshold: number | null;
  management_response: boolean;
  post_label: PostLabel | null;
  post_label_sealed: string | null;
  final_totals: { committed: number; checkedIn: number | null; tookPart: number | null; shifts?: Array<{ startsAt: string; endsAt: string; note?: string | null; noteSealed?: boolean; signedUp: number }> } | null;
  has_image: boolean;
  file_name: string | null;
  created_at: Date;
  withheld_at: Date | null;
  withheld_counter_notice_at: Date | null;
  withheld_ref?: string | null;
  room_meeting?: { at: string; mode: 'in_person' | 'virtual'; where: string; whereSealed?: true; whereHistory?: true } | null;
  room_answers?: { name: string; answer: 'yes' | 'no' }[];
}

type RawPostRow = Omit<
  PostInventoryRow,
  | 'content'
  | 'question'
  | 'options'
  | 'organizer_agreed'
  | 'strike_event'
  | 'meeting_event'
  | 'test_event'
  | 'automated'
  | 'notify'
  | 'closes_at'
  | 'file_name'
  | 'author_username'
  | 'mention_usernames'
  | 'edited_at'
  | 'editor_username'
  | 'author_lead'
> & {
  content_enc: Buffer | null;
  question_enc: Buffer | null;
  options_enc: Buffer | null;
  meta_enc: Buffer | null;
  file_name_enc: Buffer | null;
  author_username_enc: Buffer | null;
  author_username_sealed: Buffer | null;
  author_username_hash_enc: Buffer | null;
  mention_username_encs: Array<Buffer | null>;
  mention_handles: string[];
  edited_at_enc: Buffer | null;
  editor_username_enc: Buffer | null;
  editor_is_organizer: boolean;
  organizer_participant_id: string | null;
};

function editorName(row: PostInventoryRow, organizerUsername: string | null): string {
  if (row.editor_is_organizer) return organizerUsername ? `${organizerUsername} (organizer)` : 'Organizer';
  return row.editor_username ? `@${row.editor_username}` : REDACTED;
}

function pollAnswersValue(answers: PollAnswers, maxChoices: number | null): Copy {
  if (answers === 'several') return { key: 'data.inv.fieldValue.poll-answers-several', params: { max: maxChoices ?? 0 } };
  return answers === 'score' ? 'data.inv.fieldValue.poll-answers-score' : 'data.inv.fieldValue.poll-answers-one';
}

function frozenResultFields(result: FrozenPollResult, options: string[], answers: PollAnswers): DataField[] {
  const fields: DataField[] = [];
  const label = (i: number) => options[i] ?? `option ${i}`;
  if (answers === 'score' && result.scores) {
    result.scores.forEach((scores, i) => {
      const average = averageScore(scores);
      if (average !== null) {
        fields.push(
          enc(visible('data.inv.field.poll-results-final', { key: 'data.inv.fieldValue.poll-score-result', params: { option: label(i), average: average.toFixed(1), count: result.counts[i] ?? 0 } }), 1),
        );
      }
      fields.push(
        enc(
          visible('data.inv.field.poll-scores-final', {
            key: 'data.inv.fieldValue.poll-score-counts',
            params: { option: label(i), five: scores[4] ?? 0, four: scores[3] ?? 0, three: scores[2] ?? 0, two: scores[1] ?? 0, one: scores[0] ?? 0 },
          }),
          1,
        ),
      );
    });
  } else {
    const results = options.map((o, i) => `${o}: ${result.counts[i] ?? 0}`).join(', ');
    fields.push(encIfPresent(valueField('data.inv.field.poll-results-final', results || null), 1));
  }
  if (result.respondents !== undefined) fields.push(enc(visible('data.inv.field.poll-responses', String(result.respondents)), 1));
  result.split?.forEach((part, i) => {
    if (part.confirmedUnder5) {
      fields.push(enc(visible('data.inv.field.poll-results-confirmed', { key: 'data.inv.fieldValue.poll-part-few', params: { option: label(i) } }), 1));
    } else if (part.confirmed !== null) {
      fields.push(enc(visible('data.inv.field.poll-results-confirmed', { key: 'data.inv.fieldValue.poll-part', params: { option: label(i), confirmed: part.confirmed } }), 1));
    }
  });
  return fields;
}

function postOpening(row: PostInventoryRow, hideAuthor: boolean, purpose: 'post' | 'poll-question', sealed: string | null): SealedOpening | null {
  if (hideAuthor || !sealed) return null;
  if (row.author_type !== 'organizer' && (!row.author_handle || (!row.author_key && !row.history_sealed))) return null;
  const record = purpose === 'post' && !row.history_sealed
    ? recordWords({ strikeEvent: row.strike_event, meetingEvent: row.meeting_event, testEvent: row.test_event })
    : null;
  return {
    form: 'text',
    sealed,
    purpose: record?.purpose ?? purpose,
    channel: channelOf(row.audience),
    binding: {
      author: sealedAuthor({ authorType: row.author_type, authorHandle: row.author_handle, authorKey: row.author_key }),
      parent: row.reply_to_post_id ?? null,
      place: record?.place ?? '',
      ...historyOf(row),
    },
    frankingTag: row.franking_tag ?? '',
  };
}

function authorKeyNote(convertedLater: boolean): Copy {
  return convertedLater ? 'data.inv.fieldNote.worked-out-by-us-from-the-writers-key' : 'data.inv.fieldNote.worked-out-by-the-writers-app-from-their-own';
}

function historyOf(row: PostInventoryRow): { history?: string } {
  return row.history_sealed ? { history: new Date(row.created_at).toISOString() } : {};
}

function postSealedNote(row: PostInventoryRow): Copy {
  return sealedPostNote(row.audience, row.history_sealed === true);
}
function sealedPostNote(audience: PostAudience | undefined, historySealed: boolean): Copy {
  if (!historySealed) return sealedNote(audience);
  return audience === 'leads'
    ? 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-rooms-key'
    : audience === 'verified'
      ? 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-verified-chats-key'
      : 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-groups-key';
}

function sealedNote(audience: PostAudience | undefined): Copy {
  return audience === 'leads'
    ? 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-rooms-key'
    : audience === 'verified'
      ? 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-verified-chats-key'
      : 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key';
}

// One post as a record: its words as stored, or, when sealed in a browser, handed to the viewer's app to
// open. A post withheld under a copyright claim shows its words to nobody and its author only to them. Who
// triggered an announcement, and the author's standing when posting, are withheld from every viewer.
function postToRecord(
  row: PostInventoryRow,
  organizerUsername: string | null,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
): DataRecord {
  const organizerAuthorName = row.author_participant_id !== null ? row.author_username : organizerUsername;
  const author =
    row.author_type === 'organizer'
      ? organizerAuthorName
        ? `${organizerAuthorName} (organizer)`
        : 'Organizer'
      :
        `@${row.author_username ?? row.author_handle ?? '?'}`;
  const ownedByViewer = viewer.role === 'participant' && row.author_participant_id === viewer.subjectId;
  const authoredByViewer =
    viewer.participantId !== null
    && (row.author_participant_id !== null
      ? row.author_participant_id === viewer.participantId
      : row.author_type === 'organizer' && row.organizer_participant_id === viewer.participantId);
  const hideAuthor = row.withheld_at !== null && !authoredByViewer;
  const authorHeld = 'data.inv.fieldNote.while-a-post-is-withheld-only-its-author-is';
  const fields: DataField[] = [
    hideAuthor
      ? enc(hiddenFromYou('data.inv.field.author', authorHeld), 1)
      : row.author_type === 'participant' && row.author_name_opening
        ? openable(enc(visible('data.inv.field.author', author), 1), row.author_name_opening)
        : enc(visible('data.inv.field.author', author), 1),
  ];
  if (hideAuthor) {
    fields.push(hiddenFromYou('data.inv.field.author-id', authorHeld));
  } else if (row.author_type === 'participant') {
    fields.push(
      row.author_handle
        ? visible('data.inv.field.author-id', row.author_handle, 'data.inv.fieldNote.the-short-public-tag-that-links-this-post-to')
        : notStored('data.inv.field.author-id', 'data.inv.fieldNote.the-author-has-left-so-this-post-is-no-longer'),
    );
  }
  if (row.withheld_at) {
    const held = 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open';
    if (row.type === 'poll') {
      fields.push(hiddenFromYou('data.inv.field.question', held));
      fields.push(hiddenFromYou('data.inv.field.options', held));
      fields.push(encIfPresent(dateField('data.inv.field.poll-closes', row.closes_at), 1));
    } else {
      fields.push(hiddenFromYou('data.inv.field.message', held));
    }
    fields.push(dateField('data.inv.field.withheld-on', row.withheld_at));
    fields.push(
      authoredByViewer
        ? valueField(
            'data.inv.field.takedown-reference',
            row.withheld_ref ?? null,
            'data.inv.fieldNote.quote-this-when-you-write-to-the-copyright',
          )
        : hiddenFromYou(
            'data.inv.field.takedown-reference',
            'data.inv.fieldNote.the-reference-is-shown-only-to-the-person-who',
          ),
    );
    fields.push(
      authoredByViewer
        ? row.withheld_counter_notice_at
          ? dateField('data.inv.field.counter-notification-recorded', row.withheld_counter_notice_at)
          : notStored(
              'data.inv.field.counter-notification-recorded',
              'data.inv.fieldNote.nothing-is-recorded-until-you-file-one-through',
            )
        : hiddenFromYou(
            'data.inv.field.counter-notification-recorded',
            'data.inv.fieldNote.whether-the-author-has-answered-this-claim-is',
          ),
    );
  } else if (row.type === 'poll') {
    if (row.text_sealed) {
      const question = enc(hiddenFromYou('data.inv.field.question', row.history_sealed ? postSealedNote(row) : 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key'), 1);
      const options = enc(hiddenFromYou('data.inv.field.options', row.history_sealed ? postSealedNote(row) : 'data.inv.fieldNote.sealed-on-the-writers-device-with-the-groups-key'), 1);
      const asked = postOpening(row, hideAuthor, 'poll-question', row.question);
      const askedBy = asked && asked.form === 'text' ? asked.binding!.author : null;
      fields.push(asked ? openable(question, asked) : question);
      fields.push(asked && askedBy !== null && row.options && row.options.length > 0
        ? openable(options, {
            form: 'list',
            items: row.options.map((o, i) => ({
              form: 'text' as const, sealed: o, purpose: 'poll-option', channel: channelOf(row.audience), binding: { author: askedBy, parent: null, place: String(i), ...historyOf(row) }, parentFrom: asked,
              ...(row.history_sealed ? { frankingTag: row.option_tags?.[i] ?? '' } : {}),
            })),
          })
        : options);
    } else {
      fields.push(encIfPresent(valueField('data.inv.field.question', row.question), 1));
      fields.push(enc(visible('data.inv.field.options', (row.options ?? []).join(', ')), 1));
    }
    fields.push(encIfPresent(dateField('data.inv.field.poll-closes', row.closes_at), 1));
    fields.push(enc(visible('data.inv.field.poll-answers', pollAnswersValue(row.poll_answers ?? 'one', row.max_choices)), 1));
    if (row.frozen_result) {
      const labels = row.text_sealed ? row.frozen_result.options.map((_, i) => String(i + 1)) : (row.options ?? []);
      fields.push(...frozenResultFields(row.frozen_result, labels, row.poll_answers ?? 'one'));
    }
  } else if (row.text_sealed) {
    const message = enc(hiddenFromYou('data.inv.field.message', postSealedNote(row)), 1);
    const opening = postOpening(row, hideAuthor, 'post', row.content);
    fields.push(opening ? openable(message, opening) : message);
  } else if (row.document_ref?.titleSealed) {
    const message = enc(hiddenFromYou('data.inv.field.message', sealedNote(row.audience)), 1);
    const title = row.document_ref.title;
    fields.push(row.content && row.content.includes(title)
      ? openable(message, {
          form: 'within', text: row.content,
          part: { form: 'text', sealed: title, purpose: 'document-title', channel: row.audience === 'verified' ? 'verified' : 'all', binding: { author: '', parent: null, place: '' } },
        })
      : message);
  } else {
    fields.push(encIfPresent(valueField('data.inv.field.message', row.content), 1));
  }
  if (row.has_franking_tag) {
    fields.push(enc(hiddenFromYou('data.inv.field.check-for-reports', row.history_sealed
      ? 'data.inv.fieldNote.made-on-a-device-of-the-organizing-team-when'
      : 'data.inv.fieldNote.made-on-the-writers-device-from-the-message'), 1));
  }
  if (row.option_tags && row.option_tags.length > 0) {
    fields.push(enc(hiddenFromYou('data.inv.field.check-of-its-words', 'data.inv.fieldNote.made-on-a-device-of-the-organizing-team-when'), 1));
  }
  if (row.author_key) {
    const keyNote = authorKeyNote(row.history_sealed === true);
    fields.push(enc(hideAuthor
      ? hiddenFromYou('data.inv.field.the-key-it-was-written-with', keyNote)
      : visible('data.inv.field.the-key-it-was-written-with', row.author_key, keyNote), 1));
  }
  if (row.reply_to_post_id) fields.push(visible('data.inv.field.in-reply-to', 'data.inv.fieldValue.another-post-in-this-feed'));
  if ((row.mention_usernames ?? []).length > 0 && row.withheld_at) {
    fields.push(
      enc(hiddenFromYou('data.inv.field.names-mentioned', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1),
    );
  } else if ((row.mention_usernames ?? []).length > 0) {
    fields.push(
      enc(
        visible(
          'data.inv.field.names-mentioned',
          row.mention_usernames.map((n) => `@${n}`).join(', '),
          'data.inv.fieldNote.one-plaintext-link-per-member-this-message',
        ),
        1,
      ),
    );
  }
  if (row.automated) fields.push(enc(visible('data.inv.field.automatic-announcement', 'data.inv.fieldValue.yes'), 1));
  if (row.notify) fields.push(enc(visible('data.inv.field.sent-as-a-notification', 'data.inv.fieldValue.yes'), 1));
  if (row.organizer_agreed) fields.push(enc(visible('data.inv.field.organizer-endorsed', 'data.inv.fieldValue.yes'), 1));
  const withheldHere = row.withheld_at !== null && !authoredByViewer;
  if (row.document_ref) {
    fields.push(
      withheldHere
        ? enc(hiddenFromYou('data.inv.field.linked-document', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
        : row.document_ref.titleSealed
        ? openable(enc(hiddenFromYou('data.inv.field.linked-document', sealedNote(row.audience)), 1), {
            form: 'text', sealed: row.document_ref.title, purpose: 'document-title', channel: row.audience === 'verified' ? 'verified' : 'all',
            binding: { author: '', parent: null, place: '' },
          })
        : enc(visible('data.inv.field.linked-document', row.document_ref.title), 1),
    );
    fields.push(enc(visible('data.inv.field.linked-document-id', row.document_ref.id), 1));
  }
  if (row.strike_event) fields.push(enc(visible('data.inv.field.strike-announcement', row.strike_event), 1));
  if (row.meeting_event) fields.push(enc(visible('data.inv.field.meeting-announcement', row.meeting_event), 1));
  if (row.test_event) fields.push(enc(visible('data.inv.field.test-announcement', row.test_event), 1));
  if (row.room_meeting) {
    fields.push(enc(visible('data.inv.field.meeting-time', new Date(row.room_meeting.at).toISOString()), 1));
    fields.push(enc(visible('data.inv.field.in-person-or-virtual', row.room_meeting.mode === 'virtual' ? 'data.inv.fieldValue.meeting-virtual' : 'data.inv.fieldValue.meeting-in-person'), 1));
    fields.push(enc(withheldHere
      ? hiddenFromYou('data.inv.field.where-or-the-link', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open')
      : row.room_meeting.whereSealed
      ? openable(hiddenFromYou('data.inv.field.where-or-the-link', row.room_meeting.whereHistory ? 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-rooms-key' : sealedNote('leads')), {
          form: 'text', sealed: row.room_meeting.where, purpose: 'meeting-details', channel: 'leads',
          ...(row.room_meeting.whereHistory ? { binding: { author: '', parent: '', place: '', history: new Date(row.created_at).toISOString() } } : {}),
        })
      : visible('data.inv.field.where-or-the-link', row.room_meeting.where), 1));
    for (const a of row.room_answers ?? []) {
      fields.push(visible('data.inv.field.room-answer', { key: a.answer === 'yes' ? 'data.inv.fieldValue.room-answer-yes' : 'data.inv.fieldValue.room-answer-no', params: { name: a.name } }));
    }
  }
  if (row.threshold != null) fields.push(enc(visible('data.inv.field.poll-threshold', `${row.threshold}%`), 1));
  if (row.management_response) fields.push(enc(visible('data.inv.field.management-response', 'data.inv.fieldValue.yes'), 1));
  if (row.post_label === 'win') fields.push(enc(visible('data.inv.field.label-win', 'data.inv.fieldValue.yes'), 1));
  if (row.post_label === 'whyIn') fields.push(enc(visible('data.inv.field.label-why-in', 'data.inv.fieldValue.yes'), 1));
  if (row.post_label_sealed) {
    const field = enc(hiddenFromYou('data.inv.field.label', sealedNote(row.audience)), 1);
    fields.push(hideAuthor
      ? field
      : openable(field, {
          form: 'post-label',
          sealed: row.post_label_sealed,
          author: row.author_type === 'organizer' ? 'organizer' : `@${row.author_handle ?? ''}`,
          parent: row.reply_to_post_id ?? null,
        }));
  }
  if (row.final_totals) {
    const t = row.final_totals;
    const value: Copy = t.tookPart != null
      ? { key: 'data.inv.fieldValue.final-count-test', params: { committed: t.committed, tookPart: t.tookPart } }
      : row.meeting_event
      ? { key: 'data.inv.fieldValue.final-count-meeting', params: { committed: t.committed } }
      : t.checkedIn != null
        ? { key: 'data.inv.fieldValue.final-count-strike', params: { committed: t.committed, checkedIn: t.checkedIn } }
        : { key: 'data.inv.fieldValue.final-count-strike-no-checkin', params: { committed: t.committed } };
    fields.push(enc(visible('data.inv.field.final-count', value), 1));
    for (const sh of t.shifts ?? []) {
      fields.push(
        enc(visible('data.inv.field.strike-shift-totals', { key: 'data.inv.fieldValue.strike-shift-total', params: { start: sh.startsAt, end: sh.endsAt, count: sh.signedUp } }), 1),
      );
      if (sh.note) fields.push(shiftField('data.inv.field.strike-shifts', { startsAt: sh.startsAt, endsAt: sh.endsAt, note: sh.note, ...(sh.noteSealed === true ? { noteSealed: true as const } : {}) }, row.audience === 'verified' ? 'verified' : 'all'));
    }
  }
  if (row.actor_recorded) {
    fields.push(
      row.actor_participant_id
        ? hiddenFromYou('data.inv.field.who-published-this-announcement','data.inv.fieldNote.this-is-an-automatic-announcement-so-it-is',
          )
        : notStored('data.inv.field.who-published-this-announcement','data.inv.fieldNote.it-was-published-by-a-member-who-has-since',
          ),
    );
  }
  if (row.edited_at) {
    fields.push(
      enc(
        visible('data.inv.field.when-this-was-last-edited',
          row.edited_at ? fmt(new Date(row.edited_at)) : REDACTED,'data.inv.fieldNote.editing-a-post-records-when-and-the-feed-shows',
        ),
        1,
      ),
    );
    const wroteIt = row.author_participant_id ?? row.actor_participant_id ?? row.organizer_participant_id;
    const selfEdit = row.edited_by_participant_id !== null && row.edited_by_participant_id === wroteIt;
    if (!selfEdit) {
      fields.push(
        row.edited_by_participant_id === null
          ? notStored('data.inv.field.who-last-edited-it','data.inv.fieldNote.the-member-who-edited-it-has-since-left-and',
            )
          :
            enc(
              visible('data.inv.field.who-last-edited-it',
                editorName(row, organizerUsername),'data.inv.fieldNote.a-different-lead-corrected-this-record-they',
              ),
              1,
            ),
      );
    }
  }
  fields.push(
    row.author_lead === null
      ? notStored('data.inv.field.authors-authority-when-posted', 'data.inv.fieldNote.not-recorded-this-post-predates-the-app')
      : enc(
          hiddenFromYou('data.inv.field.authors-authority-when-posted','data.inv.fieldNote.whether-this-posts-author-was-running-the',
          ),
          1,
        ),
  );
  if (mediaUploadsEnabled) {
    fields.push(visible('data.inv.field.photo-attached', yesNo(row.has_image)));
    fields.push(
      row.withheld_at && row.file_name
        ? enc(hiddenFromYou('data.inv.field.document-attached', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
        : row.file_name
          ? enc(visible('data.inv.field.document-attached', row.file_name), 1)
          : visible('data.inv.field.document-attached', 'data.inv.fieldValue.no'),
    );
  }
  fields.push(dateField('data.inv.field.posted', row.created_at));
  const kinds = invCopy.titles.kind;
  const kind = row.strike_event
    ? kinds.strikeAnnouncement
    : row.meeting_event
      ? kinds.meetingAnnouncement
      : row.test_event
        ? kinds.structureTestRecord
      : row.type === 'poll'
        ? kinds.poll
        : row.automated
          ? kinds.automaticAnnouncement
          : row.notify
            ? kinds.announcement
            : kinds.message;
  const who =
    row.author_type === 'organizer'
      ? organizerAuthorName
        ? `${organizerAuthorName} (organizer)`
        : invCopy.titles.who.organizer
      : `@${row.author_username ?? row.author_handle ?? '?'}`;
  const title: Copy = hideAuthor
    ? invCopy.posts.withheldTitle(fmt(row.created_at))
    : invCopy.titles.message(who, kind, fmt(row.created_at));
  return ownedByViewer ? { title, fields, deletedOnLeave: true } : { title, fields };
}

// Posts are read for one channel at a time, so each section lists only its own channel's posts.
async function pagePosts(
  db: Pool,
  initiativeId: string,
  organizerUsername: string | null,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
  audience: PostAudience,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const before = decKeyset(opts.cursor);
  const params: unknown[] = [initiativeId, opts.limit + 1, audience];
  let keyset = '';
  if (before) {
    keyset = 'and (p.created_at < $4 or (p.created_at = $4 and p.id < $5))';
    params.push(before.createdAt, before.id);
  }
  const { rows } = await db.query<RawPostRow>(
    `select p.id, p.type, p.content_enc, p.question_enc, p.options_enc, p.meta_enc, p.author_type,
            p.author_participant_id, p.actor_participant_id, p.actor_recorded, p.reply_to_post_id, p.created_at,
            p.edited_at_enc, p.edited_by_participant_id,
            e.username_enc as editor_username_enc, coalesce(e.is_organizer, false) as editor_is_organizer,
            o.id as organizer_participant_id,
            a.username_enc as author_username_enc,
            a.username_sealed as author_username_sealed,
            a.username_hash_enc as author_username_hash_enc,
            a.handle as author_handle,
            (select coalesce(array_agg(mh.username_enc order by mh.handle), '{}')
               from post_mentions pm join participants mh on mh.id = pm.participant_id
              where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_username_encs,
            (select coalesce(array_agg(mh.handle order by mh.handle), '{}')
               from post_mentions pm join participants mh on mh.id = pm.participant_id
              where pm.post_id = p.id and (mh.username_enc is not null or mh.username_hash_digest is not null)) as mention_handles,
            p.withheld_at, p.withheld_counter_notice_at,
            exists(select 1 from post_images pi where pi.post_id = p.id) as has_image,
            (select pf.file_name_enc from post_files pf where pf.post_id = p.id) as file_name_enc
     from posts p
     left join participants a on a.id = p.author_participant_id
     left join participants e on e.id = p.edited_by_participant_id
     left join participants o on o.initiative_id = p.initiative_id and o.is_organizer
     where p.initiative_id = $1 and p.audience = $3 ${keyset}
     order by p.created_at desc, p.id desc
     limit $2`,
    params,
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const last = page[page.length - 1];
  const withheldIds = page.filter((r) => r.withheld_at).map((r) => r.id);
  const withheldRefs = new Map<string, string>();
  if (withheldIds.length > 0) {
    const { rows: refRows } = await db.query<{ post_id: string; post_ref: string }>(
      `select post_id, (array_agg(post_ref))[1] as post_ref
         from reports where post_id = any($1::uuid[]) group by post_id`,
      [withheldIds],
    );
    for (const r of refRows) withheldRefs.set(r.post_id, r.post_ref);
  }
  const roomAnswers = new Map<string, { name: string; answer: 'yes' | 'no' }[]>();
  if (audience === 'leads' && page.length > 0) {
    const dekRef = (await db.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId])).rows[0]?.content_dek_ref;
    const answers = dekRef ? await resolvedRoomAnswers(db, km, dekRef, page.map((r) => r.id)) : [];
    if (answers.length > 0) {
      const { rows: members } = await db.query<{ id: string; handle: string; username_enc: Buffer | null }>(
        'select id, handle, username_enc from participants where id = any($1::uuid[])',
        [[...new Set(answers.map((a) => a.participantId))]],
      );
      const byId = new Map(members.map((m) => [m.id, m]));
      for (const a of answers) {
        const m = byId.get(a.participantId);
        if (!m) continue;
        const list = roomAnswers.get(a.postId) ?? [];
        list.push({ name: (await decryptName(decryptContent, m.username_enc)) ?? m.handle, answer: a.answer });
        roomAnswers.set(a.postId, list);
      }
    }
  }
  const records = await Promise.all(
    page.map(async (row) => {
      let meta: { strikeEvent?: string | null; meetingEvent?: string | null; testEvent?: string | null; roomMeeting?: { at: string; mode: 'in_person' | 'virtual'; where: string; whereSealed?: true; whereHistory?: true } | null; notify?: boolean; automated?: boolean; organizerAgreed?: boolean; closesAt?: string | null; pollResult?: FrozenPollResult | null; pollAnswers?: PollAnswers | null; maxChoices?: number | null; documentRef?: { id: string; title: string; titleSealed?: true } | null; authorLead?: boolean; threshold?: number | null; managementResponse?: boolean; postLabel?: PostLabel | null; postLabelSealed?: string; finalTotals?: { committed: number; checkedIn: number | null; tookPart: number | null; shifts?: Array<{ startsAt: string; endsAt: string; note?: string | null; noteSealed?: boolean; signedUp: number }> } | null; textSealed?: boolean; frankingTag?: string; authorKey?: string; historySealed?: boolean; optionTags?: string[] } = {};
      if (row.meta_enc) {
        try {
          meta = JSON.parse(await decryptContent(row.meta_enc));
        } catch {
          meta = {};
        }
      }
      const collapsed = meta.pollResult ?? null;
      const contentText = row.content_enc === null ? null : await decryptContent(row.content_enc);
      return postToRecord(
        {
          ...row,
          author_username: await decryptName(decryptContent, row.author_username_enc),
          author_name_opening:
            row.author_username_enc === null && row.author_handle
              ? await ownNameOpening({ handle: row.author_handle, username_sealed: row.author_username_sealed, username_hash_enc: row.author_username_hash_enc }, decryptContent)
              : null,
          mention_usernames: (
            await Promise.all(
              (row.mention_username_encs ?? []).map((e, i) =>
                e === null ? Promise.resolve(row.mention_handles?.[i] ?? null) : decryptName(decryptContent, e),
              ),
            )
          ).filter((n): n is string => n !== null),
          editor_username: await decryptName(decryptContent, row.editor_username_enc),
          edited_at: await decryptName(decryptContent, row.edited_at_enc),
          type: collapsed ? 'poll' : row.type,
          file_name: row.file_name_enc ? await decryptContent(row.file_name_enc).catch(() => '[file]') : null,
          content: collapsed ? null : contentText,
          question: collapsed ? contentText : (row.question_enc === null ? null : await decryptContent(row.question_enc)),
          options: collapsed ? collapsed.options : (row.options_enc === null ? null : (JSON.parse(await decryptContent(row.options_enc)) as string[])),
          organizer_agreed: meta.organizerAgreed ?? false,
          strike_event: meta.strikeEvent ?? null,
          meeting_event: meta.meetingEvent ?? null,
          test_event: meta.testEvent ?? null,
          automated: meta.automated ?? false,
          notify: meta.notify ?? false,
          closes_at: meta.closesAt ? new Date(meta.closesAt) : null,
          document_ref: meta.documentRef ?? null,
          author_lead: meta.authorLead ?? null,
          threshold: meta.threshold ?? null,
          management_response: meta.managementResponse ?? false,
          post_label: meta.postLabel ?? null,
          post_label_sealed: typeof meta.postLabelSealed === 'string' ? meta.postLabelSealed : null,
          final_totals: meta.finalTotals ?? null,
          frozen_result: collapsed ?? undefined,
          poll_answers: collapsed || row.type === 'poll' ? (meta.pollAnswers ?? 'one') : null,
          max_choices: meta.maxChoices ?? null,
          withheld_ref: withheldRefs.get(row.id) ?? null,
          room_meeting: meta.roomMeeting ?? null,
          room_answers: roomAnswers.get(row.id) ?? [],
          text_sealed: meta.textSealed === true,
          audience,
          has_franking_tag: typeof meta.frankingTag === 'string',
          franking_tag: typeof meta.frankingTag === 'string' ? meta.frankingTag : null,
          author_key: typeof meta.authorKey === 'string' ? meta.authorKey : null,
          history_sealed: meta.textSealed === true && meta.historySealed === true,
          option_tags: meta.textSealed === true && meta.historySealed === true && Array.isArray(meta.optionTags) ? meta.optionTags : null,
        },
        organizerUsername,
        viewer,
        mediaUploadsEnabled,
      );
    }),
  );
  return {
    records,
    hasMore,
    cursor: hasMore && last ? encKeyset({ createdAt: last.created_at.toISOString(), id: last.id }) : null,
  };
}

// The organizers' room. The organizers see its messages, listed as the feed's are. Anyone else sees one
// record saying the messages exist and are withheld, with their count. The section is always present.
async function buildRoomCategory(
  db: Pool,
  initiativeId: string,
  organizerUsername: string | null,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory> {
  const total = await countRows(
    db,
    `select count(*) as count from posts where initiative_id = $1 and audience = 'leads'`,
    [initiativeId],
  );
  if (!viewer.isLead) {
    return {
      key: 'room',
      title: invCopy.room.title,
      description: invCopy.room.descriptionWithheld,
      records: [
        {
          title: invCopy.room.withheldTitle,
          fields: [
            enc(
              hiddenFromYou('data.inv.field.room-messages', 'data.inv.fieldNote.the-organizers-room-is-a-private-channel'),
              1,
            ),
          ],
        },
      ],
      note: invCopy.room.countNote(total),
    };
  }
  const page = await pagePosts(
    db, initiativeId, organizerUsername, viewer,
    { limit: DATA_PAGE_SIZE, cursor: null }, mediaUploadsEnabled, decryptContent, 'leads', km,
  );
  return {
    key: 'room',
    title: invCopy.room.title,
    description: invCopy.room.description(page.hasMore),
    records: page.records,
    note: invCopy.room.countNote(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// The Verified chat, on the same pattern: its readers see its messages and its own events, and anyone else
// one withheld record with the count, plus their own earlier answers. The section is always present.
async function buildVerifiedCategory(
  db: Pool,
  initiativeId: string,
  organizerUsername: string | null,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  const total = await countRows(db, `select count(*) as count from posts where initiative_id = $1 and audience = 'verified'`, [initiativeId]);
  if (viewer.verifiedChat === 'outside') {
    return {
      key: 'verified',
      title: invCopy.verified.title,
      description: invCopy.verified.descriptionWithheld,
      records: [
        {
          title: invCopy.verified.withheldTitle,
          fields: [
            enc(hiddenFromYou('data.inv.field.verified-chat-messages', 'data.inv.fieldNote.the-verified-chat-is-a-private-channel'), 1),
            enc(hiddenFromYou('data.inv.field.verified-only-events', 'data.inv.fieldNote.verified-only-events-are-withheld'), 1),
          ],
        },
        ...(await verifiedEventRecords(db, initiativeId, viewer, decryptContent, km, false)),
      ],
      note: invCopy.verified.countNote(total),
    };
  }
  const page = await pagePosts(
    db, initiativeId, organizerUsername, viewer,
    { limit: DATA_PAGE_SIZE, cursor: null }, mediaUploadsEnabled, decryptContent, 'verified', km,
  );
  return {
    key: 'verified',
    title: invCopy.verified.title,
    description: invCopy.verified.description(page.hasMore),
    records: [...(await verifiedEventRecords(db, initiativeId, viewer, decryptContent, km, true)), ...page.records],
    note: invCopy.verified.countNote(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// A Verified-chat event: its readers see the event, its totals as of the five-minute step and their own
// answers, and anyone else only their own answers. Who else answered is never shown, and the check-in code
// goes only to the organizers.
async function verifiedEventRecords(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
  reader: boolean,
): Promise<DataRecord[]> {
  const events = reader ? await readVerifiedEvents(db, { unwrapDek: (_ref: string, enc: Buffer) => decryptContent(enc) }, initiativeId, '') : new Map();
  const mine = viewer.participantId ? await ownVerifiedAnswers(db, initiativeId, viewer.participantId, km) : new Map();
  const cutoff = countingCutoff(viewer.totalsWindowMs ?? 5 * 60 * 1000);
  const records: DataRecord[] = [];
  for (const kind of ['meeting', 'strike', 'test'] as VerifiedEventKind[]) {
    const state = events.get(kind);
    const own = mine.get(kind);
    if (!state && !own) continue;
    const rounded = 'data.inv.fieldNote.rounded-up-to-the-next-five-minute-update';
    const ownFields: DataField[] =
      kind === 'test'
        ? [
            { ...visible('data.inv.field.you-said-you-are-in', yesNo(own?.committed ?? false)), deletedOnLeave: own?.committed === true },
            ...(own?.committedFrom ? [{ ...dateField('data.inv.field.counted-from-you-are-in', own.committedFrom, rounded), deletedOnLeave: true }] : []),
            { ...visible('data.inv.field.you-said-you-did-it', yesNo(own?.tookPart ?? false)), deletedOnLeave: own?.tookPart === true },
            ...(own?.tookPartFrom ? [{ ...dateField('data.inv.field.counted-from-you-did-it', own.tookPartFrom, rounded), deletedOnLeave: true }] : []),
          ]
        : kind === 'strike'
          ? [
              { ...visible('data.inv.field.you-committed-to-the-strike', yesNo(own?.committed ?? false)), deletedOnLeave: own?.committed === true },
              ...(own?.committedFrom ? [{ ...dateField('data.inv.field.when-you-committed-to-the-strike', own.committedFrom, rounded), deletedOnLeave: true }] : []),
              own?.checkedInAt
                ? { ...dateField('data.inv.field.checked-in', own.checkedInAt), deletedOnLeave: true }
                : visible('data.inv.field.checked-in', 'data.inv.fieldValue.no'),
            ]
          : [
              { ...visible('data.inv.field.you-rsvpd-to-the-meeting', yesNo(own?.committed ?? false)), deletedOnLeave: own?.committed === true },
              ...(own?.committedFrom ? [{ ...dateField('data.inv.field.when-you-rsvpd', own.committedFrom, rounded), deletedOnLeave: true }] : []),
            ];
    const title = kind === 'meeting' ? invCopy.verified.meetingTitle : kind === 'strike' ? invCopy.verified.strikeTitle : invCopy.verified.testTitle;
    if (!state) {
      records.push({ title, fields: ownFields });
      continue;
    }
    const totals = await countVerifiedAnswers(db, initiativeId, kind, cutoff);
    const verifiedDetails = (label: Copy, s: VerifiedTimedEvent, purpose: 'strike-details' | 'meeting-details'): DataField =>
      s.detailsSealed && s.details !== null
        ? openable(enc(hiddenFromYou(label, sealedNote('verified')), 1), {
            form: 'text', sealed: s.details, purpose, channel: 'verified',
            binding: { author: '', parent: '', place: eventPlace(purpose === 'strike-details' ? 'strike' : 'meeting', s.at) },
          })
        : encIfPresent(valueField(label, s.details), 1);
    const eventFields: DataField[] = isTestEvent(state)
      ? [
          (() => {
            const params = { date: state.date, target: state.targetPct, size: state.workforceSize };
            const field = enc(
              visible(
                'data.inv.field.majority-test',
                state.actionSealed
                  ? { key: 'data.inv.fieldValue.majority-test-running-sealed', params }
                  : { key: 'data.inv.fieldValue.majority-test-running', params: { action: state.action, ...params } },
                'data.inv.fieldNote.the-running-majority-test-what-the-group',
              ),
              1,
            );
            return state.actionSealed
              ? openable(field, {
                  form: 'copy', key: 'data.inv.fieldValue.majority-test-running', params,
                  sealedParams: { action: { form: 'text', sealed: state.action, purpose: 'test-action', channel: 'verified', binding: { author: '', parent: '', place: eventPlace('test', state.date) } } },
                })
              : field;
          })(),
          visible('data.inv.field.total-said-they-are-in', String(totals.committed)),
          visible('data.inv.field.total-said-they-did-it', String(totals.tookPart)),
          keyedOneWay('data.inv.field.who-answered-the-majority-test', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
        ]
      : kind === 'strike'
        ? [
            enc(dateField('data.inv.field.strike-date', new Date(state.at)), 1),
            enc(dateField('data.inv.field.strike-end', state.end ? new Date(state.end) : null), 1),
            verifiedDetails('data.inv.field.strike-details', state, 'strike-details'),
            visible('data.inv.field.check-in-enabled', yesNo(state.checkin !== undefined)),
            ...(state.checkin
              ? [
                  enc(dateField('data.inv.field.check-in-started', new Date(state.checkin.startedAt)), 1),
                  viewer.isLead
                    ? enc(visible('data.inv.field.check-in-code', state.checkin.code), 1)
                    : enc(hiddenFromYou('data.inv.field.check-in-code', 'data.inv.fieldNote.visible-only-to-the-organizer-and-co-organizers-who'), 1),
                ]
              : []),
            visible('data.inv.field.total-strike-commitments', String(totals.committed)),
            keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
            ...(await strikeShiftFields(db, initiativeId, 'verified', decryptContent)),
          ]
        : [
            enc(dateField('data.inv.field.meeting-date', new Date(state.at)), 1),
            enc(dateField('data.inv.field.meeting-end', state.end ? new Date(state.end) : null), 1),
            verifiedDetails('data.inv.field.meeting-details', state, 'meeting-details'),
            visible('data.inv.field.total-meeting-rsvps', String(totals.committed)),
            keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
          ];
    records.push({ title, fields: [...eventFields, ...ownFields] });
  }
  return records;
}

async function buildPostsCategory(
  db: Pool,
  initiativeId: string,
  organizerUsername: string | null,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory> {
  const [page, total] = await Promise.all([
    pagePosts(db, initiativeId, organizerUsername, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, mediaUploadsEnabled, decryptContent, 'all', km),
    countRows(db, `select count(*) as count from posts where initiative_id = $1 and audience = 'all'`, [initiativeId]),
  ]);

  return {
    key: 'posts',
    title: invCopy.posts.title,
    description: invCopy.posts.description(page.hasMore),
    records: page.records,
    note: invCopy.posts.countNote(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

function pollVotesDisclosureRecord(): DataRecord {
  return {
    title: invCopy.pollVotes.othersTitle,
    fields: [
      keyedOneWay('data.inv.field.who-voted-which-way','data.inv.fieldNote.while-a-poll-is-open-every-participants-vote',
      ),
    ],
  };
}

// Poll votes. The main organizer sees each poll's totals and their own vote, and anyone else their own
// answers and when they gave them. Who else voted which way is listed as stored and shown to nobody, and
// the words of a poll that is withheld or sealed are not printed.
async function pollAnswersOf(metaEnc: Buffer | null, decryptContent: DecryptContent): Promise<PollAnswers> {
  if (!metaEnc) return 'one';
  try {
    const meta = JSON.parse(await decryptContent(metaEnc)) as { pollAnswers?: PollAnswers | null };
    return meta.pollAnswers ?? 'one';
  } catch {
    return 'one';
  }
}

async function pagePollVotes(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const ownVoteLinks = async (participantId: string): Promise<string[]> => {
    const { rows: ids } = await db.query<{ id: string; content_dek_ref: string }>(
      `select p.id, i.content_dek_ref from posts p join initiatives i on i.id = p.initiative_id where p.initiative_id = $1 and p.type = 'poll'`,
      [initiativeId],
    );
    if (ids.length === 0) return [];
    const key = await answerLinkKey(km, ids[0]!.content_dek_ref);
    return ids.map((r) => answerLink(key, 'poll', r.id, participantId));
  };
  if (viewer.role === 'organizer') {
    const { rows: polls } = await db.query<{
      id: string;
      question_enc: Buffer | null;
      options_enc: Buffer | null;
      meta_enc: Buffer | null;
      withheld_at: Date | null;
      author_type: string; author_handle: string | null; reply_to_post_id: string | null; audience: PostAudience; created_at: Date;
    }>(
      `select p.id, p.question_enc, p.options_enc, p.meta_enc, p.withheld_at, ${POST_AUTHOR_COLUMNS}
         from posts p left join participants a on a.id = p.author_participant_id
        where p.initiative_id = $1 and p.audience in ('all', 'verified') and p.type = 'poll'
        order by p.created_at, p.id limit $2 offset $3`,
      [initiativeId, opts.limit + 1, offset],
    );
    const hasMore = polls.length > opts.limit;
    const page = hasMore ? polls.slice(0, opts.limit) : polls;
    const asOf = organizingAsOf(viewer);
    const byPoll = await tallyPolls(db, page.map((p) => p.id), asOf);
    const ownVotes = new Map<string, NonNullable<ReturnType<typeof answerFromRow>>>();
    if (viewer.participantId && page.length > 0) {
      const links = await ownVoteLinks(viewer.participantId);
      const { rows: mine } = await db.query<{ poll_id: string; option_index: number | null; choices: number[] | null; ratings: number[] | null; responded_at: Date; confirmed: boolean }>(
        `select poll_id, option_index, choices, ratings, responded_at, confirmed from poll_responses
          where poll_id = any($1::uuid[]) and member_link = any($2::text[])`,
        [page.map((p) => p.id), links],
      );
      for (const row of mine) {
        const answer = answerFromRow(row);
        if (!answer) continue;
        ownVotes.set(row.poll_id, answer);
        if (asOf && row.responded_at >= asOf) byPoll.set(row.poll_id, withOwnAnswer(byPoll.get(row.poll_id) ?? [], answer, row.confirmed));
      }
    }
    const records = await Promise.all(
      page.map(async (poll) => {
        const answers = await pollAnswersOf(poll.meta_enc, decryptContent);
        const held = poll.withheld_at !== null;
        const sealed = await pollIsSealed(poll.meta_enc, decryptContent);
        const options: string[] =
          held || sealed || poll.options_enc === null ? [] : JSON.parse(await decryptContent(poll.options_enc));
        const raw = byPoll.get(poll.id) ?? [];
        const optionCount = Math.max(options.length, ...raw.map((r) => r.idx + 1), 0);
        const totals = totalsFrom(raw, optionCount, answers);
        const label = (i: number) => (sealed ? String(i + 1) : (options[i] ?? `option ${i}`));
        return {
          title: held
            ? invCopy.pollVotes.withheldPoll
            : sealed || poll.question_enc === null
              ? invCopy.pollVotes.unnamedPoll
              : await decryptContent(poll.question_enc),
          fields: [
            ...(sealed && !held
              ? [await (async () => {
                  const stored = await storedPostOpening(poll, 'poll-question', poll.question_enc, decryptContent, viewer);
                  const field = enc(hiddenFromYou('data.inv.field.poll', stored.note), 1);
                  return stored.opening ? openable(field, stored.opening) : field;
                })()]
              : []),
            keyedOneWay('data.inv.field.who-voted-which-way', 'data.inv.fieldNote.stored-against-a-participant-id-but-revealed'),
            ...(() => {
              const mine = ownVotes.get(poll.id);
              if (!mine) return [];
              const value =
                mine.kind === 'several'
                  ? { field: 'data.inv.field.your-choices', text: mine.choices.map(label).join(', ') }
                  : mine.kind === 'score'
                    ? { field: 'data.inv.field.your-scores', text: mine.ratings.map((s, i) => (s > 0 ? `${label(i)}: ${s}` : null)).filter((l): l is string => l !== null).join(', ') }
                    : { field: 'data.inv.field.your-vote', text: label(mine.optionIndex) };
              return [{ ...(held ? enc(hiddenFromYou(value.field, 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1) : enc(visible(value.field, value.text, sealed ? 'data.inv.fieldNote.the-options-are-sealed-so-your-answer-is' : undefined), 1)), deletedOnLeave: true }];
            })(),
            ...totals.counts.flatMap((count, i) => {
              if (count === 0) return [];
              if (answers !== 'score') return [visible(label(i), String(count))];
              const average = averageScore(totals.scores?.[i] ?? []);
              return [visible(label(i), { key: 'data.inv.fieldValue.poll-score-result', params: { option: label(i), average: (average ?? 0).toFixed(1), count } })];
            }),
            ...(answers !== 'one' && totals.respondents > 0 ? [visible('data.inv.field.poll-responses', String(totals.respondents))] : []),
          ],
        };
      }),
    );
    return { records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
  }

  const { rows } = await db.query<{
    question_enc: Buffer | null;
    options_enc: Buffer | null;
    option_index: number | null;
    choices: number[] | null;
    ratings: number[] | null;
    responded_at: Date;
    withheld_at: Date | null;
    meta_enc: Buffer | null;
    author_type: string; author_handle: string | null; reply_to_post_id: string | null; audience: PostAudience; created_at: Date;
  }>(
    `select p.question_enc, p.options_enc, p.meta_enc, pr.option_index, pr.choices, pr.ratings, pr.responded_at, p.withheld_at, ${POST_AUTHOR_COLUMNS}
     from poll_responses pr join posts p on p.id = pr.poll_id left join participants a on a.id = p.author_participant_id
     where p.initiative_id = $1 and pr.member_link = any($4::text[])
     order by p.created_at, p.id limit $2 offset $3`,
    [initiativeId, opts.limit + 1, offset, await ownVoteLinks(viewer.subjectId)],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  return {
    records: await Promise.all(
      page.map(async (row) => {
        const held = row.withheld_at !== null;
        const sealed = await pollIsSealed(row.meta_enc, decryptContent);
        const options: string[] =
          held || sealed || row.options_enc === null ? [] : JSON.parse(await decryptContent(row.options_enc));
        const answer = answerFromRow(row);
        const label = (i: number) => (sealed ? String(i + 1) : (options[i] ?? `option ${i}`));
        const yours: { field: string; value: string } =
          answer?.kind === 'several'
            ? { field: 'data.inv.field.your-choices', value: answer.choices.map(label).join(', ') }
            : answer?.kind === 'score'
              ? {
                  field: 'data.inv.field.your-scores',
                  value: answer.ratings
                    .map((score, i) => (score > 0 ? `${label(i)}: ${score}` : null))
                    .filter((line): line is string => line !== null)
                    .join(', '),
                }
              : { field: 'data.inv.field.your-vote', value: label(answer?.kind === 'one' ? answer.optionIndex : 0) };
        const stored = sealed && !held ? await storedPostOpening(row, 'poll-question', row.question_enc, decryptContent, viewer) : null;
        const asked = stored?.opening ?? null;
        const sealedOptions: string[] = asked && row.options_enc
          ? await decryptContent(row.options_enc).then((raw) => JSON.parse(raw) as string[]).catch(() => [])
          : [];
        const optionAt = (i: number): SealedOpening | { text: string } =>
          asked && sealedOptions[i]
            ? {
              form: 'text', sealed: sealedOptions[i]!, purpose: 'poll-option', channel: asked.channel,
              binding: { author: asked.binding!.author, parent: null, place: String(i), ...stored!.history }, parentFrom: asked,
              ...(stored!.history.history !== undefined ? { frankingTag: stored!.optionTags?.[i] ?? '' } : {}),
            }
            : { text: label(i) };
        const answerParts: Array<SealedOpening | { text: string }> = [];
        if (answer?.kind === 'several') {
          answer.choices.forEach((c, i) => {
            if (i > 0) answerParts.push({ text: ', ' });
            answerParts.push(optionAt(c));
          });
        } else if (answer?.kind === 'score') {
          answer.ratings.forEach((score, i) => {
            if (score <= 0) return;
            if (answerParts.length > 0) answerParts.push({ text: ', ' });
            answerParts.push(optionAt(i), { text: `: ${score}` });
          });
        } else answerParts.push(optionAt(answer?.kind === 'one' ? answer.optionIndex : 0));
        const answerOpening: SealedOpening | null = sealedOptions.length > 0 ? { form: 'parts', parts: answerParts } : null;
        return {
          fields: [
            held
              ? enc(hiddenFromYou('data.inv.field.poll', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
              : sealed
                ? (() => {
                    const field = enc(hiddenFromYou('data.inv.field.poll', stored?.note ?? sealedNote(row.audience)), 1);
                    return asked ? openable(field, asked) : field;
                  })()
                : enc(visible('data.inv.field.poll', row.question_enc === null ? 'data.inv.fieldValue.poll': await decryptContent(row.question_enc)), 1),
            held
              ? enc(hiddenFromYou(yours.field, 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
              : (() => {
                  const field = enc(visible(yours.field, yours.value, sealed ? 'data.inv.fieldNote.the-options-are-sealed-so-your-answer-is' : undefined), 1);
                  return answerOpening ? openable(field, answerOpening) : field;
                })(),
            dateField('data.inv.field.voted', row.responded_at),
          ],
          deletedOnLeave: true,
        };
      }),
    ),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

async function buildPollVotesCategory(db: Pool, initiativeId: string, viewer: InventoryViewer, decryptContent: DecryptContent, km: ContentDecryptor): Promise<DataCategory> {
  const page = await pagePollVotes(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent, km);
  if (viewer.role === 'organizer') {
    return {
      key: 'poll_votes',
      title: invCopy.pollVotes.title,
      description: invCopy.pollVotes.organizerDescription(page.hasMore),
      records: page.records,
      note: page.records.length === 0 && !page.hasMore ? invCopy.pollVotes.organizerEmptyNote : undefined,
      pagination: { hasMore: page.hasMore, cursor: page.cursor },
    };
  }
  return {
    key: 'poll_votes',
    title: invCopy.pollVotes.title,
    description: invCopy.pollVotes.participantDescription,
    records: [pollVotesDisclosureRecord(), ...page.records],
    note: page.records.length === 0 && !page.hasMore ? invCopy.pollVotes.participantEmptyNote : undefined,
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// Agreements with posts. Anyone but the main organizer sees the posts they agreed with and when, and that
// everyone else's agreements are stored and shown to nobody.
function agreementsDisclosureRecord(): DataRecord {
  return {
    title: invCopy.agreements.othersTitle,
    fields: [
      keyedOneWay('data.inv.field.who-agreed', 'data.inv.fieldNote.stored-as-post-participant-rows-and-revealed'),
    ],
  };
}

async function pageAgreements(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  if (viewer.role !== 'participant') return { records: [], hasMore: false, cursor: null };
  const offset = decOffset(opts.cursor);
  const seat = await answerSeat(db, km, viewer.subjectId);
  const ownLinks = seat ? (await agreedPostIdsOf(db, initiativeId)).map((postId) => seatLink(seat, 'agreement', postId)) : [];
  const { rows } = await db.query<{
    content_enc: Buffer | null;
    question_enc: Buffer | null;
    meta_enc: Buffer | null;
    created_at_enc: Buffer | null;
    withheld_at: Date | null;
    author_type: string; author_handle: string | null; reply_to_post_id: string | null; audience: PostAudience; type: string; created_at: Date;
  }>(
    `select p.content_enc, p.question_enc, p.meta_enc, pa.created_at_enc, p.withheld_at, p.type, ${POST_AUTHOR_COLUMNS}
     from post_agreements pa join posts p on p.id = pa.post_id left join participants a on a.id = p.author_participant_id
     where p.initiative_id = $1 and pa.member_link = any($4::text[])
     order by p.id limit $2 offset $3`,
    [initiativeId, opts.limit + 1, offset, ownLinks],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  return {
    records: await Promise.all(
      page.map(async (row) => {
        const held = row.withheld_at !== null;
        const sealed = !held && (await pollIsSealed(row.meta_enc, decryptContent));
        const content = !held && !sealed && row.content_enc ? await decryptContent(row.content_enc) : null;
        const question = !held && !sealed && row.question_enc ? await decryptContent(row.question_enc) : null;
        const whenIso = row.created_at_enc ? await decryptContent(row.created_at_enc).catch(() => null) : null;
        return {
          fields: [
            held
              ? enc(hiddenFromYou('data.inv.field.you-agreed-with', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
              : sealed
                ? await (async () => {
                    const stored = row.type === 'poll'
                      ? await storedPostOpening(row, 'poll-question', row.question_enc, decryptContent, viewer)
                      : await storedPostOpening(row, 'post', row.content_enc, decryptContent, viewer);
                    const field = enc(hiddenFromYou('data.inv.field.you-agreed-with', stored.note), 1);
                    return stored.opening ? openable(field, stored.opening) : field;
                  })()
                : enc(visible('data.inv.field.you-agreed-with', content ?? question ?? '(post)'), 1),
            encIfPresent(dateField('data.inv.field.when', whenIso ? new Date(whenIso) : null), 1),
          ],
          deletedOnLeave: true,
        };
      }),
    ),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

// A pending request by co-organizers to move the organizer seat. The organizers see who asked, who
// approved and when it can take effect. Other members are not shown the section at all.
async function viewerIsAcceptedCoOrganizer(db: Pool, participantId: string, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from participants
      where id = $1 and initiative_id = $2 and co_organizer_state = 'accepted'`,
    [participantId, initiativeId],
  );
  return rows.length > 0;
}

async function buildKeyReissueCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  const isLeadViewer =
    viewer.role === 'organizer'
    || (viewer.subjectId ? await viewerIsAcceptedCoOrganizer(db, viewer.subjectId, initiativeId) : false);
  if (!isLeadViewer) return null;
  const live = await findLiveReissue(db, initiativeId);
  if (!live) return null;

  const requestedBy = await displayNameForParticipant(db, live.requestedByParticipantId, km);
  const approvedBy = live.approvedByParticipantId
    ? await displayNameForParticipant(db, live.approvedByParticipantId, km)
    : null;
  return {
    key: 'organizer_key_reissues',
    title: invCopy.keyReissue.title,
    description: invCopy.keyReissue.description,
    records: [
      {
        fields: [
          visible('data.inv.field.transfer-requested-by', requestedBy ?? NOT_STORED),
          approvedBy
            ? visible('data.inv.field.transfer-approved-by', approvedBy)
            : notStored('data.inv.field.transfer-approved-by', 'data.inv.fieldNote.no-second-co-organizer-has-approved-yet-so'),
          live.eligibleAt
            ? dateField('data.inv.field.transfer-possible-from', live.eligibleAt, 'data.inv.fieldNote.the-seven-day-window-any-lead-can-stop-this')
            : notStored('data.inv.field.transfer-possible-from', 'data.inv.fieldNote.no-second-co-organizer-has-approved-yet-so'),
          visible(
            'data.inv.field.transfer-clock',
            live.frozenAt ? 'data.inv.fieldValue.paused' : 'data.inv.fieldValue.running',
            'data.inv.fieldNote.a-legal-hold-pauses-this-clock-rather-than',
          ),
        ],
      },
    ],
  };
}

// A live offer to hand the organizer seat to a co-organizer, shown to the organizers and absent for other
// members. The outgoing organizer's new member password is listed as a one-way hash.
async function buildHandoverOfferCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  if (!viewer.isLead) return null;
  const live = await findLiveHandoverOffer(db, initiativeId);
  if (!live) return null;
  const from = await displayNameForParticipant(db, live.fromParticipantId, km);
  const to = await displayNameForParticipant(db, live.toParticipantId, km);
  const { rows: [held] } = await db.query<{ sealed: boolean }>(
    "select (outgoing_password_hash like 'k1.%') as sealed from organizer_handover_offers where initiative_id = $1 and status = 'offered'",
    [initiativeId],
  );
  return {
    key: 'organizer_handover_offers',
    title: invCopy.handoverOffer.title,
    description: invCopy.handoverOffer.description,
    records: [
      {
        fields: [
          visible('data.inv.field.handover-offered-by', from ?? NOT_STORED),
          visible('data.inv.field.handover-offered-to', to ?? NOT_STORED),
          visible(
            'data.inv.field.handover-stays-co-organizer',
            live.stayCoOrganizer ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no',
          ),
          dateField('data.inv.field.handover-lapses', live.expiresAt, 'data.inv.fieldNote.handover-lapses'),
          passwordField('data.inv.field.handover-new-member-password', 'data.inv.fieldNote.handover-new-member-password', held?.sealed === true),
          ...(live.holdsOutgoingKey
            ? [
                oneWay(KEYS_LABEL, 'data.inv.fieldNote.the-outgoing-organizers-private-key-locked-on-their-device'),
                hiddenFromYou(
                  SALT_LABEL,
                  viewer.role === 'organizer'
                    ? 'data.inv.fieldNote.your-device-uses-it-with-your-password-to'
                    : 'data.inv.fieldNote.each-members-device-uses-its-own-with-their',
                ),
              ]
            : []),
        ],
      },
    ],
  };
}

// The group key: the reader's own copy, requests and answers. Every copy is stored sealed, so the server
// cannot read one. About other members the reader is told only what is true of every member, and who made
// each key and when is withheld from everyone.
async function buildGroupKeyCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
): Promise<DataCategory | null> {
  const { rows } = await db.query<{
    epochs: number; mine: number; asked: number; status: string | null; handed: number; refused: number; gave: number;
    renewal_due: boolean | null; copy_at: Date | null; asked_at: Date | null; decided_at: Date | null; made: number;
    known_at: Date | null; advance: number; renewal_copies: number;
  }>(
    `select (select count(*) from group_key_epochs where initiative_id = $1)::int as epochs,
            (select count(*) from group_key_grants where initiative_id = $1 and participant_id = $2)::int as mine,
            (select count(*) from group_key_requests where initiative_id = $1 and participant_id = $2)::int as asked,
            (select status from group_key_requests where initiative_id = $1 and participant_id = $2
              order by created_at desc limit 1) as status,
            (select count(*) from group_key_answers a join group_key_requests r on r.id = a.request_id
              where r.initiative_id = $1 and r.participant_id = $2 and a.decision = 'grant')::int as handed,
            (select count(*) from group_key_answers a join group_key_requests r on r.id = a.request_id
              where r.initiative_id = $1 and r.participant_id = $2 and a.decision = 'refuse')::int as refused,
            (select count(*) from group_key_answers
              where initiative_id = $1 and answered_by_participant_id = $2)::int as gave,
            (select renew_due_at is not null from group_key_epochs where initiative_id = $1 order by epoch desc limit 1) as renewal_due,
            (select max(granted_at) from group_key_grants where initiative_id = $1 and participant_id = $2) as copy_at,
            (select created_at from group_key_requests where initiative_id = $1 and participant_id = $2
              order by created_at desc limit 1) as asked_at,
            (select decided_at from group_key_requests where initiative_id = $1 and participant_id = $2
              order by created_at desc limit 1) as decided_at,
            (select count(*) from group_key_epochs where initiative_id = $1 and created_by_participant_id = $2)::int as made,
            (select updated_at from member_known_keys where initiative_id = $1 and participant_id = $2) as known_at,
            (select count(*) from group_key_advance_requests where initiative_id = $1 and participant_id = $2)::int as advance,
            (select count(*) from group_key_renewal_copies where initiative_id = $1 and participant_id = $2)::int as renewal_copies`,
    [initiativeId, viewer.participantId],
  );
  const counts = rows[0]!;
  const advance: DataField[] = [
    counts.advance > 0
      ? oneWay('data.inv.field.your-request-made-in-advance-for-the-next-key', 'data.inv.fieldNote.your-public-key-and-a-proof-made-from-the-invite-words-so')
      : notStored('data.inv.field.your-request-made-in-advance-for-the-next-key', 'data.inv.fieldNote.your-app-makes-it-once-it-holds-the-groups-key'),
    ...(counts.renewal_copies > 0
      ? [oneWay('data.inv.field.copies-left-for-you-when-the-key-was-renewed', 'data.inv.fieldNote.the-new-key-left-by-the-app-that-renewed-it')]
      : []),
    hiddenFromYou('data.inv.field.other-members-requests-made-in-advance', 'data.inv.fieldNote.each-holds-that-members-public-key-and-a-proof-made-from'),
  ];
  const answers: DataField[] = [];
  if (counts.status === 'waiting' || counts.handed > 0) {
    answers.push(counts.handed > 0
      ? oneWay('data.inv.field.copies-handed-to-you', 'data.inv.fieldNote.copies-of-the-group-key-that-members-apps-handed')
      : notStored('data.inv.field.copies-handed-to-you', 'data.inv.fieldNote.none-yet'));
  }
  if (counts.refused > 0) {
    answers.push(visible('data.inv.field.answers-that-the-words-did-not-match', String(counts.refused),
      'data.inv.fieldNote.how-many-members-apps-said-the-words-you'));
  }
  if (counts.handed + counts.refused > 0) {
    answers.push(hiddenFromYou('data.inv.field.which-members-apps-answered', 'data.inv.fieldNote.kept-so-each-app-answers-once-and-shown'));
    answers.push(hiddenFromYou('data.inv.field.when-each-answer-came', 'data.inv.fieldNote.kept-with-each-answer-and-shown-to-nobody'));
  }
  if (counts.gave > 0) {
    answers.push(visible('data.inv.field.answers-your-app-gave', String(counts.gave),
      'data.inv.fieldNote.how-many-newcomers-requests-your-app-answered'));
    answers.push(hiddenFromYou('data.inv.field.when-your-app-gave-them', 'data.inv.fieldNote.kept-with-each-answer-and-shown-to-nobody'));
  }
  if (counts.renewal_due) {
    answers.push(hiddenFromYou('data.inv.field.when-the-groups-next-key-is-due', 'data.inv.fieldNote.set-when-someone-leaves-or-is-removed'));
  }
  return {
    key: 'group_keys',
    title: invCopy.groupKey.title,
    description: invCopy.groupKey.description,
    records: [
      {
        fields: [
          counts.epochs > 0
            ? oneWay('data.inv.field.invite-words', 'data.inv.fieldNote.kept-locked-with-the-group-key-so-members-apps')
            : notStored('data.inv.field.invite-words', 'data.inv.fieldNote.made-with-the-group-key-the-first-time-a'),
          counts.mine > 0
            ? oneWay('data.inv.field.your-copy-of-the-group-key', 'data.inv.fieldNote.sealed-to-your-own-key-only-your-device-can')
            : notStored('data.inv.field.your-copy-of-the-group-key', 'data.inv.fieldNote.a-members-app-hands-it-to-you-once-you'),
          ...(counts.copy_at
            ? [dateField('data.inv.field.when-your-copy-was-kept', counts.copy_at, 'data.inv.fieldNote.the-newest-a-copy-is-kept-for-each-of-the')]
            : []),
          counts.status
            ? visible('data.inv.field.your-request-for-the-key', GROUP_KEY_REQUEST_VALUE[counts.status] ?? counts.status,
              'data.inv.fieldNote.your-public-key-and-proof-that-you-saw-the-one-minute')
            : notStored('data.inv.field.your-request-for-the-key', 'data.inv.fieldNote.you-have-not-asked-for-it'),
          ...(counts.asked_at ? [dateField('data.inv.field.when-you-asked-for-the-key', counts.asked_at)] : []),
          ...(counts.decided_at ? [dateField('data.inv.field.when-your-request-was-granted', counts.decided_at)] : []),
          ...(counts.made > 0
            ? [visible('data.inv.field.keys-your-app-made', String(counts.made), 'data.inv.fieldNote.how-many-of-the-groups-keys-your-app-made')]
            : []),
          ...(counts.epochs > 0
            ? [hiddenFromYou('data.inv.field.who-made-each-key-and-when', 'data.inv.fieldNote.kept-with-each-key-and-shown-to-nobody-since')]
            : []),
          ...answers,
          oneWay('data.inv.field.other-members-copies', 'data.inv.fieldNote.each-is-sealed-to-that-members-own-key-only'),
          hiddenFromYou('data.inv.field.other-members-requests-for-the-group-key', 'data.inv.fieldNote.each-holds-that-members-public-key-and-proof-that-one-minute'),
          ...advance,
          counts.known_at
            ? oneWay('data.inv.field.your-apps-record-of-each-members-key', 'data.inv.fieldNote.kept-by-your-app-so-it-can-tell-when')
            : notStored('data.inv.field.your-apps-record-of-each-members-key', 'data.inv.fieldNote.made-by-your-app-the-first-time-it-opens'),
          ...(counts.known_at ? [dateField('data.inv.field.when-your-app-last-kept-it', counts.known_at)] : []),
          oneWay('data.inv.field.other-members-records-of-keys', 'data.inv.fieldNote.each-members-app-keeps-its-own-sealed-to'),
        ],
      },
    ],
  };
}

// The organizers' room key, shown to every member: the reader's own copy and requests, if any, and that
// the organizers' copies exist, each sealed to one organizer's own key. Who left a copy, and when keys
// were made or fall due, are withheld from everyone.
async function buildRoomKeyCategory(db: Pool, initiativeId: string, viewer: InventoryViewer): Promise<DataCategory | null> {
  const { rows } = await db.query<{
    lead: boolean; epochs: number; mine: number; copy_at: Date | null; left_for_me: number; gave: number; made: number; renewal_due: boolean | null;
    asked_at: Date | null; advance: number;
  }>(
    `select exists (select 1 from participants p where p.id = $2 and (p.is_organizer or p.co_organizer_state = 'accepted')) as lead,
            (select count(*) from room_key_epochs where initiative_id = $1)::int as epochs,
            (select count(*) from room_key_grants where initiative_id = $1 and participant_id = $2)::int as mine,
            (select max(granted_at) from room_key_grants where initiative_id = $1 and participant_id = $2) as copy_at,
            (select count(*) from room_key_hand_overs where initiative_id = $1 and to_participant_id = $2)::int as left_for_me,
            (select count(*) from room_key_hand_overs where initiative_id = $1 and from_participant_id = $2)::int as gave,
            (select count(*) from room_key_epochs where initiative_id = $1 and created_by_participant_id = $2)::int as made,
            (select renew_due_at is not null from room_key_epochs where initiative_id = $1 order by epoch desc limit 1) as renewal_due,
            (select created_at from room_key_requests where initiative_id = $1 and participant_id = $2) as asked_at,
            (select count(*) from room_key_advance_requests where initiative_id = $1 and participant_id = $2)::int as advance`,
    [initiativeId, viewer.participantId],
  );
  const c = rows[0]!;
  const advance: DataField[] = [
    c.advance > 0
      ? oneWay('data.inv.field.your-request-made-in-advance-for-the-rooms-next-key', 'data.inv.fieldNote.your-public-key-and-a-proof-that-your-app-holds-the-rooms-key-so')
      : notStored('data.inv.field.your-request-made-in-advance-for-the-rooms-next-key', c.lead
        ? 'data.inv.fieldNote.your-app-makes-it-once-it-holds-the-rooms-key'
        : 'data.inv.fieldNote.only-the-organizing-teams-apps-make-one'),
    hiddenFromYou('data.inv.field.other-requests-made-in-advance-for-the-rooms-key', 'data.inv.fieldNote.each-holds-the-public-key-of-someone-on-the-organizing-team-room-advance'),
  ];
  const invited = c.lead || c.left_for_me > 0
    || (await db.query('select 1 from participants where id = $1 and co_organizer_state = $2', [viewer.participantId, 'pending'])).rows.length > 0;
  return {
    key: 'room_keys',
    title: invCopy.roomKey.title,
    description: invCopy.roomKey.description,
    records: [
      {
        fields: [
          c.mine > 0
            ? oneWay('data.inv.field.your-copy-of-the-room-key', 'data.inv.fieldNote.sealed-to-your-own-key-only-your-device-can')
            : notStored('data.inv.field.your-copy-of-the-room-key', invited
              ? 'data.inv.fieldNote.a-leads-app-hands-it-to-you-after-the-two'
              : 'data.inv.fieldNote.only-the-organizing-teams-apps-hold-it'),
          ...(c.copy_at ? [dateField('data.inv.field.when-your-copy-was-kept', c.copy_at, 'data.inv.fieldNote.the-newest-a-copy-is-kept-for-each-of-the-rooms')] : []),
          ...(c.left_for_me > 0
            ? [
                oneWay('data.inv.field.a-copy-of-the-room-key-left-for-you', 'data.inv.fieldNote.left-by-a-leads-app-after-a-safety-check-or-a-renewal'),
                hiddenFromYou('data.inv.field.who-left-it-and-when', 'data.inv.fieldNote.kept-with-the-copy-and-shown-to-nobody-since'),
              ]
            : []),
          ...(c.gave > 0
            ? [visible('data.inv.field.copies-your-app-left-for-others', String(c.gave), 'data.inv.fieldNote.how-many-copies-of-the-room-key-your-app')]
            : []),
          ...(c.made > 0
            ? [visible('data.inv.field.keys-your-app-made', String(c.made), 'data.inv.fieldNote.how-many-of-the-rooms-keys-your-app-made')]
            : []),
          ...(c.epochs > 0
            ? [hiddenFromYou('data.inv.field.who-made-each-key-and-when', 'data.inv.fieldNote.kept-with-each-key-and-shown-to-nobody-since')]
            : []),
          ...(c.asked_at
            ? [
                visible('data.inv.field.your-request-for-the-rooms-newer-keys', 'data.inv.fieldValue.group-key-waiting',
                  'data.inv.fieldNote.your-public-key-and-proof-that-your-app-holds'),
                dateField('data.inv.field.when-you-asked-for-the-key', c.asked_at),
              ]
            : []),
          ...(c.renewal_due
            ? [hiddenFromYou('data.inv.field.when-the-rooms-next-key-is-due', 'data.inv.fieldNote.set-when-someone-stops-being-on-the-organizing')]
            : []),
          oneWay('data.inv.field.other-leads-copies-of-the-room-key', 'data.inv.fieldNote.each-is-sealed-to-that-leads-own-key-only'),
          hiddenFromYou('data.inv.field.other-requests-for-the-rooms-key', 'data.inv.fieldNote.each-holds-the-askers-public-key-and-proof-room'),
          ...advance,
        ],
      },
    ],
  };
}

// The Verified chat's key, on the same pattern, shown to every member: each copy is sealed to its holder's
// own key, and when the next key is due is withheld from everyone.
async function buildVerifiedKeyCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
): Promise<DataCategory | null> {
  const { rows } = await db.query<{
    lead: boolean; epochs: number; mine: number; copy_at: Date | null; left_for_me: number; renewal_due: boolean | null;
    organizing_meta_enc: Buffer | null; lead_asked_at: Date | null; lead_advance: number;
  }>(
    `select exists (select 1 from participants p where p.id = $2 and (p.is_organizer or p.co_organizer_state = 'accepted')) as lead,
            (select count(*) from verified_key_epochs where initiative_id = $1)::int as epochs,
            (select count(*) from verified_key_lead_grants where initiative_id = $1 and participant_id = $2)::int as mine,
            (select max(granted_at) from verified_key_lead_grants where initiative_id = $1 and participant_id = $2) as copy_at,
            (select count(*) from verified_key_lead_hand_overs where initiative_id = $1 and to_participant_id = $2)::int as left_for_me,
            (select renew_due_at is not null from verified_key_epochs where initiative_id = $1 order by epoch desc limit 1) as renewal_due,
            (select organizing_meta_enc from participants where id = $2 and initiative_id = $1) as organizing_meta_enc,
            (select created_at from verified_key_lead_requests where initiative_id = $1 and participant_id = $2) as lead_asked_at,
            (select count(*) from verified_key_lead_advance_requests where initiative_id = $1 and participant_id = $2)::int as lead_advance`,
    [initiativeId, viewer.participantId],
  );
  const c = rows[0]!;
  const material = (await decryptOrganizingMeta(decryptContent, c.organizing_meta_enc))?.verifiedKey ?? null;
  const ownInRecord = material?.copies?.length ?? 0;
  const leftInRecord = material?.handOvers?.length ?? 0;
  const own = c.mine + ownInRecord;
  const left = c.left_for_me + leftInRecord;
  const notYet: Copy = c.lead
    ? 'data.inv.fieldNote.your-app-gets-it-from-someone-else-on-the-team'
    : viewer.verifiedChat === 'reader'
      ? 'data.inv.fieldNote.handed-to-your-app-at-the-verification-meeting'
      : 'data.inv.fieldNote.held-only-by-the-team-and-the-members-it-verified';
  const advance: DataField[] = [
    c.lead_advance > 0
      ? oneWay('data.inv.field.your-request-made-in-advance-for-the-verified-chats-next-key', 'data.inv.fieldNote.your-public-key-and-a-proof-that-your-app-holds-the-rooms-key-verified-advance')
      : material?.advance
        ? inRecord(true, oneWay('data.inv.field.your-request-made-in-advance-for-the-verified-chats-next-key', 'data.inv.fieldNote.your-proof-that-your-app-holds-the-verified-chats-key-kept-in-your-record'))
        : notStored('data.inv.field.your-request-made-in-advance-for-the-verified-chats-next-key', c.lead || viewer.verifiedChat === 'reader'
          ? 'data.inv.fieldNote.your-app-makes-it-once-it-holds-the-verified-chats-key'
          : 'data.inv.fieldNote.only-the-team-and-the-members-it-verified-make-one'),
    hiddenFromYou('data.inv.field.other-requests-made-in-advance-for-the-verified-chats-key', 'data.inv.fieldNote.each-holds-the-public-key-of-someone-on-the-team-or-a-verified-member'),
  ];
  return {
    key: 'verified_keys',
    title: invCopy.verifiedKey.title,
    description: invCopy.verifiedKey.description,
    records: [
      {
        fields: [
          own > 0
            ? inRecord(ownInRecord > 0, oneWay('data.inv.field.your-copy-of-the-verified-chats-key', ownInRecord > 0
              ? 'data.inv.fieldNote.sealed-to-your-own-key-kept-in-your-organizing-record'
              : 'data.inv.fieldNote.sealed-to-your-own-key-only-your-device-can'))
            : notStored('data.inv.field.your-copy-of-the-verified-chats-key', notYet),
          ...(c.copy_at ? [dateField('data.inv.field.when-your-copy-was-kept', c.copy_at)] : []),
          ...(left > 0
            ? [inRecord(leftInRecord > 0, oneWay('data.inv.field.a-copy-of-the-verified-chats-key-left-for-you', 'data.inv.fieldNote.left-sealed-to-your-own-key-who-left-it-is-not-kept'))]
            : []),
          ...(material?.request
            ? [
                enc(visible('data.inv.field.your-request-for-the-verified-chats-newer-keys', 'data.inv.fieldValue.group-key-waiting',
                  'data.inv.fieldNote.your-proof-that-your-app-holds-an-earlier-verified-key'), 1),
                enc(dateField('data.inv.field.when-you-asked-for-the-key', new Date(material.request.at)), 1),
              ]
            : []),
          ...(c.lead_asked_at
            ? [
                visible('data.inv.field.your-request-for-the-verified-chats-newer-keys', 'data.inv.fieldValue.group-key-waiting',
                  'data.inv.fieldNote.your-public-key-and-proof-that-your-app-holds-the-rooms-key'),
                dateField('data.inv.field.when-you-asked-for-the-key', c.lead_asked_at),
              ]
            : []),
          ...(c.renewal_due
            ? [hiddenFromYou('data.inv.field.when-the-verified-chats-next-key-is-due', 'data.inv.fieldNote.set-when-a-mark-is-removed-or-someone-leaves')]
            : []),
          oneWay('data.inv.field.other-copies-of-the-verified-chats-key', 'data.inv.fieldNote.each-sealed-to-its-holders-key-no-table-lists-who'),
          hiddenFromYou('data.inv.field.other-requests-for-the-verified-chats-newer-keys', 'data.inv.fieldNote.each-holds-the-askers-public-key-and-proof-verified'),
          ...advance,
        ],
      },
    ],
  };
}

// The organizing team's key, the same for every member: how many public halves exist, and the private
// halves, sealed under the room key. No maker or time is kept, and when the next is due is withheld from
// everyone.
async function buildTeamKeyCategory(db: Pool, initiativeId: string): Promise<DataCategory | null> {
  const { rows } = await db.query<{ epochs: number; second: number; due: boolean | null }>(
    `select (select count(*) from team_key_epochs where initiative_id = $1)::int as epochs,
            (select count(kem_public_key) from team_key_epochs where initiative_id = $1)::int as second,
            (select renew_due_at is not null from team_key_epochs where initiative_id = $1 order by epoch desc limit 1) as due`,
    [initiativeId],
  );
  const c = rows[0]!;
  return {
    key: 'team_keys',
    title: invCopy.teamKey.title,
    description: invCopy.teamKey.description,
    records: [
      {
        fields: [
          c.epochs > 0
            ? visible('data.inv.field.the-organizing-teams-public-keys', String(c.epochs), 'data.inv.fieldNote.every-members-app-seals-to-the-newest')
            : notStored('data.inv.field.the-organizing-teams-public-keys'),
          c.epochs > 0
            ? oneWay('data.inv.field.the-organizing-teams-private-keys', 'data.inv.fieldNote.sealed-under-the-rooms-key-only-the-team')
            : notStored('data.inv.field.the-organizing-teams-private-keys'),
          ...(c.second > 0
            ? [
                visible('data.inv.field.the-organizing-teams-second-public-keys', String(c.second), 'data.inv.fieldNote.members-apps-seal-to-both-kinds-of-key'),
                oneWay('data.inv.field.the-organizing-teams-second-private-keys', 'data.inv.fieldNote.sealed-under-the-rooms-key-only-the-team'),
              ]
            : []),
          ...(c.due ? [hiddenFromYou('data.inv.field.when-the-teams-next-key-is-due', 'data.inv.fieldNote.set-when-someone-stops-being-on-the-organizing')] : []),
        ],
      },
    ],
  };
}

const inRecord = (kept: boolean, field: DataField): DataField => (kept ? enc(field, 1) : field);

const GROUP_KEY_REQUEST_VALUE: Record<string, Copy> = {
  waiting: 'data.inv.fieldValue.group-key-waiting',
  granted: 'data.inv.fieldValue.group-key-granted',
};

const RETURN_METHOD_VALUE: Record<string, Copy> = {
  work: 'data.inv.fieldValue.return-work-account',
  contact: 'data.inv.fieldValue.return-personal-email',
  key: 'data.inv.fieldValue.return-old-key-only',
};

const RETURN_STATUS_VALUE: Record<string, Copy> = {
  awaiting_proof: 'data.inv.fieldValue.return-awaiting-proof',
  pending: 'data.inv.fieldValue.return-waiting-period-running',
  completed: 'data.inv.fieldValue.return-rejoined',
  stopped: 'data.inv.fieldValue.return-stopped',
  proof_failed: 'data.inv.fieldValue.return-proof-did-not-match',
  superseded: 'data.inv.fieldValue.return-replaced',
  expired: 'data.inv.fieldValue.return-expired',
};

// A former organizer's request to rejoin as a member. The organizers see requests whose waiting period is
// running, the person who asked sees all of their own, and no one else sees any. A chosen password is
// listed as a one-way hash.
async function buildReturnRequestsCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  const rows = await returnRequestRows(db, initiativeId, viewer, DATA_PAGE_SIZE + 1, 0);
  if (rows.length === 0) return null;
  const hasMore = rows.length > DATA_PAGE_SIZE;
  return {
    key: 'organizer_returns',
    title: invCopy.orgReturn.title,
    description: invCopy.orgReturn.description,
    records: await returnRequestRecords(db, hasMore ? rows.slice(0, DATA_PAGE_SIZE) : rows, viewer, km),
    pagination: { hasMore, cursor: hasMore ? encOffset(DATA_PAGE_SIZE) : null },
  };
}

async function pageReturnRequests(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const rows = await returnRequestRows(db, initiativeId, viewer, opts.limit + 1, offset);
  const hasMore = rows.length > opts.limit;
  return {
    records: await returnRequestRecords(db, hasMore ? rows.slice(0, opts.limit) : rows, viewer, km),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

type ReturnRequestRow = {
  participant_id: string;
  method: string;
  status: string;
  created_at: Date;
  eligible_at: Date | null;
  decided_at: Date | null;
  holds_password: boolean;
  holds_key: boolean;
  holds_salt: boolean;
  password_sealed: boolean | null;
};

async function returnRequestRows(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  limit: number,
  offset: number,
): Promise<ReturnRequestRow[]> {
  const { rows } = await db.query<ReturnRequestRow>(
    `select r.participant_id, r.method,
            case
              when r.status = 'awaiting_proof' and r.proof_expires_at <= now() then 'expired'
              when r.status = 'pending' and not (${pendingReturnStillLive('r')}) then 'expired'
              else r.status
            end as status,
            r.created_at, r.eligible_at, r.decided_at,
            (r.pending_password_hash is not null) as holds_password,
            (r.pending_password_hash like 'k1.%') as password_sealed,
            (r.pending_password_salt is not null) as holds_salt,
            -- v3.13 (migration 1796000000000): the key locked under that password, held with it.
            (r.pending_private_key_by_password is not null) as holds_key
       from organizer_returns r
      where r.initiative_id = $1
        and (r.participant_id = $2 or ($3 and r.status = 'pending' and ${pendingReturnStillLive('r')}))
      order by r.created_at desc, r.id desc
      limit $4 offset $5`,
    [initiativeId, viewer.participantId, viewer.isLead, limit, offset],
  );
  return rows;
}

async function returnRequestRecords(
  db: Pool,
  rows: ReturnRequestRow[],
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataRecord[]> {
  const records: DataRecord[] = [];
  for (const row of rows) {
    const name = await displayNameForParticipant(db, row.participant_id, km);
    records.push({
      fields: [
        visible('data.inv.field.return-former-organizer', name ?? NOT_STORED),
        visible('data.inv.field.return-proved-with', RETURN_METHOD_VALUE[row.method] ?? row.method),
        visible('data.inv.field.return-status', RETURN_STATUS_VALUE[row.status] ?? row.status),
        dateField('data.inv.field.return-asked-on', row.created_at),
        dateField('data.inv.field.return-takes-effect', row.eligible_at, 'data.inv.fieldNote.return-takes-effect'),
        dateField('data.inv.field.return-settled-on', row.decided_at),
        row.holds_password
          ? passwordField('data.inv.field.return-chosen-password', 'data.inv.fieldNote.return-chosen-password', row.password_sealed === true)
          : notStored('data.inv.field.return-chosen-password', 'data.inv.fieldNote.return-chosen-password'),
        ...(row.holds_key
          ? [
              oneWay(
                KEYS_LABEL,
                row.participant_id === viewer.subjectId
                  ? 'data.inv.fieldNote.your-private-key-locked-on-your-device-by-the'
                  : 'data.inv.fieldNote.every-members-keys-are-stored-locked-only-that',
              ),
            ]
          : []),
        ...(row.holds_salt
          ? [
              hiddenFromYou(
                SALT_LABEL,
                row.participant_id === viewer.subjectId
                  ? 'data.inv.fieldNote.your-device-uses-it-with-your-password-to'
                  : 'data.inv.fieldNote.each-members-device-uses-its-own-with-their',
              ),
            ]
          : []),
      ],
    });
  }
  return records;
}

// Records of one of the organizers removing a post they did not write. The main organizer sees who removed
// it, in which chat, and when the post was made. Anyone else sees that such records exist, withheld.
async function buildDeletionMarkersCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  const total = await countRows(db, 'select count(*) as count from post_deletions where initiative_id = $1', [
    initiativeId,
  ]);
  if (total === 0) return null;
  const isOrganizer = viewer.role === 'organizer';
  const page = isOrganizer
    ? await listPostDeletions(db, initiativeId, km, DATA_PAGE_SIZE)
    : { markers: [], total };
  const records: DataRecord[] = isOrganizer
    ? page.markers.map(deletionMarkerRecord)
    : [
        {
          fields: [
            enc(
              hiddenFromYou('data.inv.field.deleted-by','data.inv.fieldNote.which-co-organizer-removed-a-post-they-did-not',
              ),
              1,
            ),
          ],
        },
      ];
  const oldest = page.markers[page.markers.length - 1];
  const hasMore = isOrganizer && page.markers.length >= DATA_PAGE_SIZE && total > page.markers.length;
  return {
    key: 'post_deletions',
    title: invCopy.deletionMarkers.title,
    description: invCopy.deletionMarkers.description,
    records,
    note: invCopy.deletionMarkers.note(total, page.markers.length, isOrganizer),
    ...(isOrganizer
      ? {
          pagination: {
            hasMore,
            cursor: hasMore && oldest ? encKeyset({ createdAt: oldest.postCreatedAt.toISOString(), id: oldest.id }) : null,
          },
        }
      : {}),
  };
}

function deletionMarkerRecord(m: {
  deletedByName: string | null;
  audience: PostAudience;
  postCreatedAt: Date;
}): DataRecord {
  return {
    fields: [
      enc(visible('data.inv.field.deleted-by', m.deletedByName ?? REDACTED), 1),
      visible(
        'data.inv.field.which-chat',
        m.audience === 'leads'
          ? 'data.inv.fieldValue.the-organizers-room'
          : m.audience === 'verified'
            ? 'data.inv.fieldValue.the-verified-chat'
            : 'data.inv.fieldValue.the-general-feed',
      ),
      dateField('data.inv.field.where-it-sat-in-the-feed', m.postCreatedAt),
    ],
  };
}

async function pagePostDeletions(
  db: Pool,
  initiativeId: string,
  opts: { limit: number; cursor: string | null },
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const cursor = decKeyset(opts.cursor);
  const page = await listPostDeletions(
    db,
    initiativeId,
    km,
    opts.limit,
    cursor ? { postCreatedAt: cursor.createdAt, id: cursor.id } : undefined,
  );
  const oldest = page.markers[page.markers.length - 1];
  const hasMore = page.markers.length >= opts.limit;
  return {
    records: page.markers.map(deletionMarkerRecord),
    hasMore,
    cursor: hasMore && oldest ? encKeyset({ createdAt: oldest.postCreatedAt.toISOString(), id: oldest.id }) : null,
  };
}

// Bookmarks: the viewer's own private ones and the shared ones, in the channels they read. A viewer who
// does not read the organizers' room or the Verified chat is told its bookmarks exist, with a count. Other
// members' private bookmarks are not listed.
async function buildBookmarksCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  km: ContentDecryptor,
): Promise<DataCategory> {
  const readable = [
    'all',
    ...(viewer.isLead ? ['leads'] : []),
    ...(viewer.verifiedChat === 'reader' ? ['verified'] : []),
  ];
  const visibleAudience = `and p.audience in (${readable.map((a) => `'${a}'`).join(', ')})`;
  const total = await countRows(
    db,
    `select count(*) as count from post_bookmarks pb join posts p on p.id = pb.post_id
      where p.initiative_id = $1 ${visibleAudience}
        and (pb.scope = 'global'
             or (pb.owner_role = $2 and ($2 = 'organizer' or pb.owner_link = any($3::text[]))))`,
    [
      initiativeId,
      viewer.role,
      viewer.role === 'participant'
        ? await ownBookmarkLinks(db, km, { role: 'participant', subjectId: viewer.subjectId }, await ownBookmarkedPosts(db, km, viewer.subjectId))
        : [],
    ],
  );
  const roomTotal = viewer.isLead
    ? 0
    : await countRows(
        db,
        `select count(*) as count from post_bookmarks pb join posts p on p.id = pb.post_id
          where p.initiative_id = $1 and p.audience = 'leads'`,
        [initiativeId],
      );
  const verifiedTotal = viewer.verifiedChat === 'outside'
    ? await countRows(
        db,
        `select count(*) as count from post_bookmarks pb join posts p on p.id = pb.post_id
          where p.initiative_id = $1 and p.audience = 'verified'`,
        [initiativeId],
      )
    : 0;
  const verifiedWithheld: DataRecord[] = viewer.verifiedChat === 'outside'
    ? [{
        title: invCopy.bookmarks.verifiedWithheldTitle,
        fields: [
          enc(
            hiddenFromYou('data.inv.field.verified-chat-bookmarks', {
              key: 'data.inv.fieldNote.the-verified-chat-keeps-its-own-bookmarks',
              params: { count: verifiedTotal },
            }),
            1,
          ),
        ],
      }]
    : [];
  const page = await pageBookmarks(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, km);
  const ownList = viewer.participantId ? await indexedBookmarkPosts(db, km, viewer.participantId) : null;
  const listRecord: DataRecord = {
    fields: [
      ownList === null
        ? notStored('data.inv.field.your-list-of-bookmarked-posts', 'data.inv.fieldNote.which-posts-you-bookmarked-kept-so-yours-can-be-found')
        : enc(visible('data.inv.field.your-list-of-bookmarked-posts', String(ownList.length), 'data.inv.fieldNote.which-posts-you-bookmarked-kept-so-yours-can-be-found'), 1),
      enc(hiddenFromYou('data.inv.field.other-members-lists-of-bookmarked-posts', 'data.inv.fieldNote.each-members-own-list-shown-to-no-one-else'), 1),
    ],
  };
  return {
    key: 'bookmarks',
    title: invCopy.bookmarks.title,
    description: invCopy.bookmarks.description,
    records: viewer.isLead
      ? [...page.records, ...verifiedWithheld, listRecord]
      : [...page.records, ...verifiedWithheld, listRecord, {
          title: invCopy.bookmarks.roomWithheldTitle,
          fields: [
            enc(
              hiddenFromYou('data.inv.field.room-bookmarks', {
                key: 'data.inv.fieldNote.the-organizers-room-keeps-its-own-bookmarks',
                params: { count: roomTotal },
              }),
              1,
            ),
          ],
        }],
    note: invCopy.bookmarks.note(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

async function pageBookmarks(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const bookmarks = await bookmarksForViewer(
    db,
    initiativeId,
    { role: viewer.role, subjectId: viewer.subjectId, isLead: viewer.isLead, canReadVerified: viewer.verifiedChat === 'reader' },
    km,
    'any',
    { limit: opts.limit + 1, offset },
  );
  const hasMore = bookmarks.length > opts.limit;
  const records: DataRecord[] = (hasMore ? bookmarks.slice(0, opts.limit) : bookmarks).map((b) => ({
    fields: [
      b.nameSealed
        ? b.scope === 'private' && /^s[12]\./.test(b.name)
          ? openable(enc(hiddenFromYou('data.inv.field.name', 'data.inv.fieldNote.sealed-on-your-device-to-your-own-key-so'), 1), { form: 'own-bookmark', sealed: b.name, postId: b.postId, channel: channelOf(b.audience) })
          : openable(enc(hiddenFromYou('data.inv.field.name', sealedNote(b.audience)), 1), {
              form: 'text', sealed: b.name, purpose: 'bookmark-name', channel: channelOf(b.audience), binding: { author: '', parent: '', place: b.postId },
            })
        : enc(visible('data.inv.field.name', b.name), 1),
      visible('data.inv.field.visibility', b.scope === 'global' ? 'data.inv.fieldValue.shared-with-everyone': 'data.inv.fieldValue.only-you'),
      ...(b.scope === 'global' ? [visible('data.inv.field.high-priority', yesNo(b.highPriority))] : []),
      dateField('data.inv.field.added', b.createdAt),
    ],
    deletedOnLeave: viewer.role === 'participant' && b.scope === 'private',
  }));
  return { records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

// The main organizer sees only how many agreements are recorded, not who agreed with what.
async function buildAgreementsCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory> {
  if (viewer.role === 'organizer') {
    const total = await countRows(
      db,
    `select count(*) as count from post_agreements pa join posts p on p.id = pa.post_id where p.initiative_id = $1`,
      [initiativeId],
    );
    return {
      key: 'agreements',
      title: invCopy.agreements.title,
      description: invCopy.agreements.organizerDescription,
      records: [
        {
          fields: [
            visible('data.inv.field.total-agreements-recorded', String(total)),
            keyedOneWay('data.inv.field.who-agreed', 'data.inv.fieldNote.each-agreement-is-stored-as-a-post-participant'),
          ],
        },
      ],
    };
  }

  const page = await pageAgreements(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent, km);
  return {
    key: 'agreements',
    title: invCopy.agreements.title,
    description: invCopy.agreements.participantDescription,
    records: [agreementsDisclosureRecord(), ...page.records],
    note: page.records.length === 0 && !page.hasMore ? invCopy.agreements.participantEmptyNote : undefined,
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// Strike commitments, meeting replies and pledges: everyone, the main organizer included, sees the totals
// and their own, with when, and their own trial-action answers and shift sign-ups. Who else answered is
// listed as stored and shown to nobody.
async function buildCommitmentsCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory> {
  const strikeCount = await countRows(db, 'select count(*) as count from strike_commitments where initiative_id = $1', [initiativeId]);
  const meetingCount = await countRows(db, 'select count(*) as count from meeting_commitments where initiative_id = $1', [initiativeId]);
  const pledgeCount = await countRows(db, 'select count(*) as count from authorization_pledges where initiative_id = $1', [initiativeId]);
  const testTotals = await countTest(db, initiativeId, viewer.totalsWindowMs ?? 5 * 60 * 1000);
  const ownId = viewer.role === 'participant' ? viewer.subjectId : viewer.participantId;
  const seat = ownId ? await answerSeat(db, km, ownId) : null;
  const { rows: testRows } = seat
    ? await db.query<{ committed_from: Date | null; took_part_from: Date | null }>(
        'select committed_from, took_part_from from test_commitments where member_link = $1',
        [seatLink(seat, 'test')],
      )
    : { rows: [] };
  const myTest = testRows[0];
  const ownTestFields: DataField[] = [
    { ...visible('data.inv.field.you-said-you-are-in', myTest?.committed_from ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no'), deletedOnLeave: myTest?.committed_from != null },
    ...(myTest?.committed_from ? [{ ...dateField('data.inv.field.counted-from-you-are-in', myTest.committed_from, 'data.inv.fieldNote.rounded-up-to-the-next-five-minute-update'), deletedOnLeave: true }] : []),
    { ...visible('data.inv.field.you-said-you-did-it', myTest?.took_part_from ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no'), deletedOnLeave: myTest?.took_part_from != null },
    ...(myTest?.took_part_from ? [{ ...dateField('data.inv.field.counted-from-you-did-it', myTest.took_part_from, 'data.inv.fieldNote.rounded-up-to-the-next-five-minute-update'), deletedOnLeave: true }] : []),
    visible('data.inv.field.total-said-they-are-in', String(testTotals.committed)),
    visible('data.inv.field.total-said-they-did-it', String(testTotals.tookPart)),
    keyedOneWay('data.inv.field.who-answered-the-majority-test', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
  ];
  const shiftFields = await ownShiftFields(db, initiativeId, viewer, decryptContent, km);

  const me = seat
    ? (
        await db.query<{
          strike_committed: boolean;
          meeting_committed: boolean;
          pledged: boolean;
          strike_committed_at: Date | null;
          meeting_committed_at_enc: Buffer | null;
          pledged_at_enc: Buffer | null;
        }>(
          `select exists(select 1 from strike_commitments where member_link = $1) as strike_committed,
                  exists(select 1 from meeting_commitments where member_link = $2) as meeting_committed,
                  exists(select 1 from authorization_pledges where member_link = $3) as pledged,
                  (select committed_at from strike_commitments where member_link = $1) as strike_committed_at,
                  (select committed_at_enc from meeting_commitments where member_link = $2) as meeting_committed_at_enc,
                  (select pledged_at_enc from authorization_pledges where member_link = $3) as pledged_at_enc`,
          [seatLink(seat, 'strike'), seatLink(seat, 'meeting'), seatLink(seat, 'pledge')],
        )
      ).rows[0]
    : undefined;
  const strikeCommitted = Boolean(me?.strike_committed);
  const meetingCommitted = Boolean(me?.meeting_committed);
  const pledged = Boolean(me?.pledged);
  const meetingAtIso = me?.meeting_committed_at_enc ? await decryptContent(me.meeting_committed_at_enc).catch(() => null) : null;
  const pledgedAtIso = me?.pledged_at_enc ? await decryptContent(me.pledged_at_enc).catch(() => null) : null;
  const ownCommitmentFields: DataField[] = [
    { ...visible('data.inv.field.you-committed-to-the-strike', yesNo(strikeCommitted)), deletedOnLeave: strikeCommitted },
    ...(strikeCommitted && me?.strike_committed_at ? [{ ...dateField('data.inv.field.when-you-committed-to-the-strike', me.strike_committed_at), deletedOnLeave: true }] : []),
    { ...visible('data.inv.field.you-rsvpd-to-the-meeting', yesNo(meetingCommitted)), deletedOnLeave: meetingCommitted },
    ...(meetingAtIso ? [{ ...encIfPresent(dateField('data.inv.field.when-you-rsvpd', new Date(meetingAtIso)), 1), deletedOnLeave: true }] : []),
    { ...visible('data.inv.field.you-pledged-support', yesNo(pledged)), deletedOnLeave: pledged },
    ...(pledgedAtIso ? [{ ...encIfPresent(dateField('data.inv.field.when-you-pledged', new Date(pledgedAtIso)), 1), deletedOnLeave: true }] : []),
  ];

  if (viewer.role === 'organizer') {
    return {
      key: 'commitments',
      title: invCopy.commitments.title,
      description: invCopy.commitments.organizerDescription,
      records: [
        {
          fields: [
            visible('data.inv.field.strike-commitments-count-only', String(strikeCount)),
            visible('data.inv.field.meeting-rsvps-count-only', String(meetingCount)),
            visible('data.inv.field.authorization-pledges-count-only', String(pledgeCount)),
            keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
            ...ownCommitmentFields,
            ...ownTestFields,
            ...shiftFields,
          ],
        },
      ],
    };
  }

  return {
    key: 'commitments',
    title: invCopy.commitments.title,
    description: invCopy.commitments.participantDescription,
    records: [
      {
        fields: [
          ...ownCommitmentFields,
          visible('data.inv.field.total-strike-commitments', String(strikeCount)),
          visible('data.inv.field.total-meeting-rsvps', String(meetingCount)),
          visible('data.inv.field.total-pledges', String(pledgeCount)),
          keyedOneWay('data.inv.field.who-else-committed-rsvpd-pledged', 'data.inv.fieldNote.stored-against-participant-ids-and-revealed-to'),
          ...ownTestFields,
          ...shiftFields,
        ],
      },
    ],
  };
}

// Photo and document attachments, listed by type or file name, size and upload time, never by content. A
// file name on a withheld post is not shown, and these sections appear only when uploads are on or some
// exist.
async function photoRecord(
  row: { mime_type_enc: Buffer | null; bytes: number; created_at_enc: Buffer | null; author_participant_id: string | null },
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
): Promise<DataRecord> {
  const [mimeType, uploadedAt] = await Promise.all([
    row.mime_type_enc ? decryptContent(row.mime_type_enc).catch(() => '[unavailable]') : Promise.resolve('[unavailable]'),
    row.created_at_enc ? decryptContent(row.created_at_enc).catch(() => null) : Promise.resolve(null),
  ]);
  const fields = [
    enc(visible('data.inv.field.type', mimeType), 1),
    visible('data.inv.field.size', `${row.bytes} bytes`),
    encIfPresent(dateField('data.inv.field.uploaded', uploadedAt ? new Date(uploadedAt) : null), 1),
  ];
  const ownedByViewer = viewer.role === 'participant' && row.author_participant_id === viewer.subjectId;
  return ownedByViewer ? { fields, deletedOnLeave: true } : { fields };
}

async function pagePhotos(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const { rows } = await db.query<{ mime_type_enc: Buffer | null; bytes: number; created_at_enc: Buffer | null; author_participant_id: string | null }>(
    `select pi.mime_type_enc, octet_length(pi.bytes_enc) as bytes, pi.created_at_enc, p.author_participant_id
     from post_images pi join posts p on p.id = pi.post_id
     where p.initiative_id = $1 and p.audience = 'all'
     order by pi.post_id limit $2 offset $3`,
    [initiativeId, opts.limit + 1, offset],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const records = await Promise.all(page.map((row) => photoRecord(row, viewer, decryptContent)));
  return { records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

async function buildPhotosCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
): Promise<DataCategory | null> {
  const [page, total] = await Promise.all([
    pagePhotos(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent),
    countRows(
      db,
      `select count(*) as count from post_images pi join posts p on p.id = pi.post_id where p.initiative_id = $1`,
      [initiativeId],
    ),
  ]);
  if (!mediaUploadsEnabled && total === 0) return null;
  return {
    key: 'photos',
    title: invCopy.photos.title,
    description: invCopy.photos.description(page.hasMore),
    records: page.records,
    note: invCopy.photos.countNote(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

async function fileRecord(
  row: {
    file_name_enc: Buffer | null;
    byte_size_enc: Buffer | null;
    created_at_enc: Buffer | null;
    author_participant_id: string | null;
    withheld_at: Date | null;
  },
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
): Promise<DataRecord> {
  const held = row.withheld_at !== null;
  const [fileName, byteSize, uploadedAt] = await Promise.all([
    held
      ? Promise.resolve(null)
      : row.file_name_enc
        ? decryptContent(row.file_name_enc).catch(() => '[unavailable]')
        : Promise.resolve('[unavailable]'),
    row.byte_size_enc ? decryptContent(row.byte_size_enc).catch(() => null) : Promise.resolve(null),
    row.created_at_enc ? decryptContent(row.created_at_enc).catch(() => null) : Promise.resolve(null),
  ]);
  const fields = [
    held
      ? enc(hiddenFromYou('data.inv.field.file-name', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
      : enc(visible('data.inv.field.file-name', fileName ?? '[unavailable]'), 1),
    encIfPresent(valueField('data.inv.field.size', byteSize ? `${byteSize} bytes` : null), 1),
    encIfPresent(dateField('data.inv.field.uploaded', uploadedAt ? new Date(uploadedAt) : null), 1),
  ];
  const ownedByViewer = viewer.role === 'participant' && row.author_participant_id === viewer.subjectId;
  return ownedByViewer ? { fields, deletedOnLeave: true } : { fields };
}

async function pageFiles(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const { rows } = await db.query<{
    file_name_enc: Buffer | null;
    byte_size_enc: Buffer | null;
    created_at_enc: Buffer | null;
    author_participant_id: string | null;
    withheld_at: Date | null;
  }>(
    `select pf.file_name_enc, pf.byte_size_enc, pf.created_at_enc, p.author_participant_id, p.withheld_at
     from post_files pf join posts p on p.id = pf.post_id
     where p.initiative_id = $1 and p.audience = 'all'
     order by pf.post_id limit $2 offset $3`,
    [initiativeId, opts.limit + 1, offset],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const records = await Promise.all(page.map((row) => fileRecord(row, viewer, decryptContent)));
  return { records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

async function buildFilesCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  mediaUploadsEnabled: boolean,
  decryptContent: DecryptContent,
): Promise<DataCategory | null> {
  const [page, total] = await Promise.all([
    pageFiles(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent),
    countRows(
      db,
      `select count(*) as count from post_files pf join posts p on p.id = pf.post_id where p.initiative_id = $1`,
      [initiativeId],
    ),
  ]);
  if (!mediaUploadsEnabled && total === 0) return null;
  return {
    key: 'files',
    title: invCopy.files.title,
    description: invCopy.files.description(page.hasMore),
    records: page.records,
    note: invCopy.files.countNote(total),
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// The join blocklist. The main organizer sees each entry's label and date, and that the address is kept
// only as a one-way hash. Anyone else sees only how many entries there are.
async function buildBlocklistCategory(
  db: Pool,
  initiativeId: string,
  verificationMethod: string,
  isOrganizer: boolean,
  km: ContentDecryptor,
): Promise<DataCategory | null> {
  const total = await countRows(
    db,
    'select count(*) as count from initiative_email_blocklist where initiative_id = $1',
    [initiativeId],
  );
  const entries = isOrganizer
    ? await listBlockedEmails(db, initiativeId, km, { limit: DATA_PAGE_SIZE + 1, offset: 0 })
    : [];
  if (verificationMethod !== 'email_code' && total === 0) return null;
  const hasMore = entries.length > DATA_PAGE_SIZE;
  const records: DataRecord[] = blocklistRecords(hasMore ? entries.slice(0, DATA_PAGE_SIZE) : entries);
  return {
    key: 'blocklist',
    title: invCopy.blocklist.title,
    description: invCopy.blocklist.description(isOrganizer),
    records,
    note: invCopy.blocklist.countNote(total),
    pagination: { hasMore, cursor: hasMore ? encOffset(DATA_PAGE_SIZE) : null },
  };
}

function blocklistRecords(entries: Array<{ label: string | null; labelSealed: boolean; createdAt: string | null }>): DataRecord[] {
  return entries.map((e) => ({
    fields: [
      e.labelSealed && e.label !== null
        ? openable(enc(hiddenFromYou('data.inv.field.label', sealedNote('leads')), 1), {
            form: 'text', sealed: e.label, purpose: 'blocklist-label', channel: 'leads',
          })
        : enc(visible('data.inv.field.label', e.label ?? '(no label)'), 1),
      keyedOneWay('data.inv.field.blocked-email'),
      encIfPresent(dateField('data.inv.field.added', e.createdAt ? new Date(e.createdAt) : null), 1),
    ],
  }));
}

async function pageBlocklist(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  km: ContentDecryptor,
): Promise<CategoryPage> {
  if (viewer.role !== 'organizer') return { records: [], hasMore: false, cursor: null };
  const offset = decOffset(opts.cursor);
  const entries = await listBlockedEmails(db, initiativeId, km, { limit: opts.limit + 1, offset });
  const hasMore = entries.length > opts.limit;
  return {
    records: blocklistRecords(hasMore ? entries.slice(0, opts.limit) : entries),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

// Fixed entries for what is held outside the group's own records: operational logs, temporary state, this
// device's storage, anonymous platform totals and legal requests. Exports made for legal requests are not
// listed one by one; the legal entry describes the capability instead.
function buildLogsCategory(): DataCategory {
  return {
    key: 'logs',
    title: invCopy.logs.title,
    description: invCopy.logs.description,
    records: [],
    note: invCopy.logs.note,
  };
}

function buildEphemeralCategory(): DataCategory {
  return {
    key: 'ephemeral',
    title: invCopy.ephemeral.title,
    description: invCopy.ephemeral.description,
    records: [],
    note: invCopy.ephemeral.note,
  };
}

function buildDeviceStorageCategory(): DataCategory {
  const copy = invCopy.deviceStorage;
  return {
    key: 'device',
    title: copy.title,
    description: copy.description,
    records: [],
    note: copy.note,
  };
}

function buildPlatformTotalsCategory(): DataCategory {
  return {
    key: 'platform-totals',
    title: invCopy.platformTotals.title,
    description: invCopy.platformTotals.description,
    records: [],
    note: invCopy.platformTotals.note,
  };
}

function buildLegalCategory(): DataCategory {
  return {
    key: 'legal',
    title: invCopy.legal.title,
    description: invCopy.legal.description,
    records: [],
    note: invCopy.legal.note,
  };
}

// The viewer's own conversations with the operators (report follow-ups and copyright notices too) and with labor
// organizers, found from the viewer's own seat, never from a handle the app sends. Others' are listed as withheld,
// and an operator's private note on the viewer's own is listed without its contents.
async function pageSupport(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const { rows: convRows } = await db.query<{
    handle: string;
    kind: string;
    member_read_at: Date | null;
    owned: boolean;
  }>(
    `select handle, kind, member_read_at, coalesce(author_link = any($2::text[]), false) as owned
       from support_conversations
      where author_link = any($2::text[])
         or ($1::text is not null and initiative_id = $1 and owner_role = 'organizer' and author_link is null)`,
    [viewer.role === 'organizer' ? initiativeId : null, await ownThreadLinks(db, km, viewer.participantId)],
  );
  if (convRows.length === 0) return { records: [], hasMore: false, cursor: null };
  const kindByHandle = new Map(convRows.map((r) => [r.handle, r.kind]));
  const handles = convRows.map((r) => r.handle);
  const readAtByHandle = new Map(
    convRows
      .filter((r) => r.owned && (r.kind === 'report' || r.kind === 'takedown' || r.kind === 'professional'))
      .map((r) => [r.handle, r.member_read_at]),
  );

  const { rows } = await db.query<{
    handle: string;
    sender_role: string;
    body_enc: Buffer | null;
    created_at: Date;
    edited_at: Date | null;
    admin_display_name: string | null;
    first_in_thread: boolean;
  }>(
    `select m.handle, m.sender_role, m.body_enc, m.created_at, m.edited_at, a.support_display_name as admin_display_name,
            (row_number() over (partition by m.handle order by m.created_at, m.id) = 1) as first_in_thread
     from support_messages m
     left join admin_accounts a on a.id = m.admin_id
     where m.handle = any($1::uuid[]) order by m.created_at, m.id limit $2 offset $3`,
    [handles, opts.limit + 1, offset],
  );
  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const deletedOnLeave = viewer.role === 'participant';
  const professional = (row: { handle: string }): boolean => kindByHandle.get(row.handle) === 'professional';
  const from = (row: { handle: string; sender_role: string; admin_display_name: string | null }): Copy =>
    row.sender_role === 'admin' && professional(row)
      ? row.admin_display_name
        ? { key: 'data.inv.fieldValue.professional-organizer-named', params: { name: row.admin_display_name } }
        : invCopy.titles.who.professionalOrganizer
      : row.sender_role === 'admin'
      ? row.admin_display_name
        ? { key: 'data.inv.fieldValue.collectivvsa-team-member', params: { name: row.admin_display_name } }
        : invCopy.titles.who.collectivvsaTeam
      : 'data.inv.fieldValue.you';
  return {
    records: await Promise.all(
      page.map(async (row) => ({
        title: row.sender_role === 'admin'
          ? invCopy.titles.message(
              professional(row) ? invCopy.titles.who.professionalOrganizer : invCopy.titles.who.collectivvsaTeam,
              invCopy.titles.kind.reply,
              row.created_at.toISOString(),
            )
          : invCopy.titles.message(invCopy.titles.who.you, invCopy.titles.kind.message, row.created_at.toISOString()),
        fields: [
          visible('data.inv.field.from', from(row)),
          visible(
            'data.inv.field.conversation',
            ((k) =>
              k === 'report'
                ? 'data.inv.fieldValue.about-a-report-you-filed'
                : k === 'takedown'
                  ? 'data.inv.fieldValue.about-a-copyright-claim-against-your-post'
                  : k === 'professional'
                    ? 'data.inv.fieldValue.professional-organizers'
                    : 'data.inv.fieldValue.contact-us')(kindByHandle.get(row.handle)),
          ),
          enc(visible('data.inv.field.message', row.body_enc ? await decryptContent(row.body_enc).catch(() => '[unavailable]') : 'data.inv.fieldValue.unavailable'), 1),
          dateField('data.inv.field.sent', row.created_at),
          dateField('data.inv.field.when-this-was-last-edited', row.edited_at),
          ...(row.first_in_thread && readAtByHandle.has(row.handle)
            ? [
                dateField(
                  'data.inv.field.last-read-this-conversation',
                  readAtByHandle.get(row.handle) ?? null,
                  professional(row)
                    ? 'data.inv.fieldNote.the-moment-you-last-had-the-professional-organizers-messages'
                    : 'data.inv.fieldNote.the-moment-you-last-had-this-conversations-messages',
                ),
              ]
            : []),
        ],
        deletedOnLeave,
      })),
    ),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

function supportDisclosureRecord(): DataRecord {
  return {
    title: invCopy.support.othersTitle,
    fields: [
      hiddenFromYou('data.inv.field.other-members-conversations','data.inv.fieldNote.every-participant-and-the-organizer-can',
      ),
    ],
  };
}

function professionalDisclosureRecord(): DataRecord {
  return {
    title: invCopy.support.othersProfessionalTitle,
    fields: [hiddenFromYou('data.inv.field.other-members-conversations', 'data.inv.fieldNote.every-member-can-write-to-professional-organizers')],
  };
}

async function hasOwnSupportNote(db: Pool, initiativeId: string, viewer: InventoryViewer, km: ContentDecryptor): Promise<boolean> {
  const { rows } = await db.query<{ has: boolean }>(
    `select exists(
       select 1 from support_notes n join support_conversations c on c.handle = n.handle
       where n.note_enc is not null
         and (c.author_link = any($2::text[])
              or ($1::text is not null and c.initiative_id = $1 and c.owner_role = 'organizer' and c.author_link is null))
     ) as has`,
    [viewer.role === 'organizer' ? initiativeId : null, await ownThreadLinks(db, km, viewer.participantId)],
  );
  return rows[0]?.has ?? false;
}

async function buildSupportCategory(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<DataCategory> {
  const [page, hasNote, convRow, professionalRow] = await Promise.all([
    pageSupport(db, initiativeId, viewer, { limit: DATA_PAGE_SIZE, cursor: null }, decryptContent, km),
    hasOwnSupportNote(db, initiativeId, viewer, km),
    db
      .query<{ created_at_enc: Buffer | null }>(
        `select created_at_enc from support_conversations
          where kind = 'member'
            and (author_link = any($2::text[])
                 or ($1::text is not null and initiative_id = $1 and owner_role = 'organizer' and author_link is null))`,
        [viewer.role === 'organizer' ? initiativeId : null, await ownThreadLinks(db, km, viewer.participantId)],
      )
      .then((r) => r.rows[0] ?? null),
    db
      .query<{ created_at_enc: Buffer | null }>(
        `select created_at_enc from support_conversations where kind = 'professional' and author_link = any($1::text[])`,
        [await ownThreadLinks(db, km, viewer.participantId)],
      )
      .then((r) => r.rows[0] ?? null),
  ]);
  const started = async (row: { created_at_enc: Buffer | null } | null, title: Copy): Promise<DataRecord[]> => {
    if (!row) return [];
    const iso = row.created_at_enc ? await decryptContent(row.created_at_enc).catch(() => null) : null;
    return [{ title, fields: [encIfPresent(dateField('data.inv.field.started', iso ? new Date(iso) : null), 1)], deletedOnLeave: viewer.role === 'participant' }];
  };
  const startedRecord = await started(convRow, invCopy.support.ownTitle);
  const professionalRecord = await started(professionalRow, invCopy.support.professionalTitle);
  const noteRecord: DataRecord = {
    title: invCopy.support.teamNoteTitle,
    fields: [
      hasNote
        ? hiddenFromYou('data.inv.field.teams-private-note-on-your-conversation','data.inv.fieldNote.the-team-has-attached-an-internal-note-to-your',
          )
        : notStored('data.inv.field.teams-private-note-on-your-conversation', 'data.inv.fieldNote.the-team-has-not-attached-an-internal-note-to'),
      hasNote
        ? enc(
            hiddenFromYou('data.inv.field.when-the-team-last-updated-that-note','data.inv.fieldNote.stored-with-the-note-encrypted-with-the',
            ),
            1,
          )
        : notStored('data.inv.field.when-the-team-last-updated-that-note'),
    ],
    deletedOnLeave: viewer.role === 'participant',
  };
  return {
    key: 'support',
    title: invCopy.support.title,
    description: invCopy.support.description(viewer.role === 'participant', viewer.professionalOrganizers === true || professionalRow !== null),
    records: [
      supportDisclosureRecord(),
      ...(viewer.professionalOrganizers === true ? [professionalDisclosureRecord()] : []),
      ...startedRecord,
      ...professionalRecord,
      noteRecord,
      ...page.records,
    ],
    note: page.records.length === 0 && !page.hasMore ? invCopy.support.emptyNote : undefined,
    pagination: { hasMore: page.hasMore, cursor: page.cursor },
  };
}

// The viewer's push notification devices: how many, when one was last switched on, and its language. The
// subscription details are encrypted with the contact key for the notification sender, and are listed
// without being shown.
async function buildPushCategory(db: Pool, initiativeId: string, viewer: InventoryViewer): Promise<DataCategory> {
  const key =
    viewer.role === 'participant'
      ? { initiativeId, ownerRole: 'participant' as const, participantId: viewer.subjectId }
      : { initiativeId, ownerRole: 'organizer' as const, participantId: null };
  const count = await countPushSubscriptions(db, key);
  const { rows: enabledRows } = await db.query<{ created_at: Date; notify_lang: string | null }>(
    `select created_at, notify_lang from push_subscriptions
      where initiative_id = $1 and owner_role = $2 and participant_id is not distinct from $3
      order by created_at desc limit 1`,
    [initiativeId, key.ownerRole, key.participantId],
  );
  const deletedOnLeave = viewer.role === 'participant';
  return {
    key: 'push',
    title: invCopy.push.title,
    description: invCopy.push.description,
    records: [
      {
        fields: [
          {
            ...visible('data.inv.field.push-devices', String(count), 'data.inv.fieldNote.how-many-of-your-browsers-devices-have-push'),
            deletedOnLeave,
          },
          {
            ...enc(
              hiddenFromYou('data.inv.field.push-subscription-details','data.inv.fieldNote.the-push-endpoint-keys-encrypted-with-the',
              ),
              2,
            ),
            deletedOnLeave,
          },
          {
            ...oneWay('data.inv.field.device-fingerprint','data.inv.fieldNote.a-one-way-hash-of-each-push-endpoint-kept-only',
            ),
            deletedOnLeave,
          },
          {
            ...dateField('data.inv.field.most-recently-enabled',
              enabledRows[0]?.created_at ?? null,'data.inv.fieldNote.when-push-was-last-switched-on-for-one-of-your',
            ),
            deletedOnLeave,
          },
          {
            ...(enabledRows[0]?.notify_lang
              ? visible(
                  'data.inv.field.push-language',
                  notifyLanguageValue(enabledRows[0].notify_lang),
                  'data.inv.fieldNote.recorded-per-device-when-you-switch-push-on',
                )
              : notStored('data.inv.field.push-language', 'data.inv.fieldNote.recorded-per-device-when-you-switch-push-on')),
            deletedOnLeave,
          },
        ],
      },
    ],
    note: count === 0 ? invCopy.push.emptyNote : undefined,
  };
}

const REPORT_REASON_LABEL: Record<ReportReason, string> = {
  illegal_csam: 'data.inv.fieldValue.illegal-content-child-safety',
  illegal_other: 'data.inv.fieldValue.illegal-activity',
  copyright: 'data.inv.fieldValue.copyright',
  harassment: 'data.inv.fieldValue.harassment-or-abuse',
  spam: 'data.inv.fieldValue.spam',
  other: 'data.inv.fieldValue.other',
};

const REPORT_KIND_LABEL: Record<string, string> = {
  message: 'data.inv.fieldValue.chat-message',
  poll: 'data.inv.fieldValue.poll-kind',
  update: 'data.inv.fieldValue.update',
};

function reportOutcome(resolution: string): Copy {
  const removed = resolution.includes('content_removed');
  const withheld = resolution.includes('content_withheld');
  const muted = resolution.includes('author_muted');
  if (removed && muted) return 'data.inv.fieldValue.reviewed-the-post-was-removed-and-the-author';
  if (removed) return 'data.inv.fieldValue.reviewed-the-post-was-removed';
  if (withheld && muted) return 'data.inv.fieldValue.reviewed-the-post-was-withheld-under-a-copyright-2';
  if (withheld) return 'data.inv.fieldValue.reviewed-the-post-was-withheld-under-a-copyright';
  if (muted) return 'data.inv.fieldValue.reviewed-the-author-was-muted';
  return 'data.inv.fieldValue.reviewed-no-action-taken';
}

// The reports the viewer filed: reason, the copy of the post kept with it, their note, status and outcome.
// Others' reports are listed as existing and withheld. An operator's private note, and whether the
// reported author was an organizer, are listed without being shown.
async function buildReportsCategory(db: Pool, initiativeId: string, viewer: InventoryViewer, decryptContent: DecryptContent, km: ContentDecryptor): Promise<DataCategory> {
  const total = viewer.participantId
    ? await countRows(db, 'select count(*) as count from reports where reporter_link = any($1::text[])', [
        (await filerLinks(db, km, viewer.participantId)).links,
      ])
    : 0;
  const reports = await listOwnReports(db, { reporterParticipantId: viewer.participantId }, km, { limit: DATA_PAGE_SIZE + 1, offset: 0 });
  const hasMore = reports.length > DATA_PAGE_SIZE;
  const deletedOnLeave = viewer.role === 'participant';
  const othersDisclosure: DataRecord = {
    title: invCopy.reports.othersTitle,
    fields: [
      hiddenFromYou('data.inv.field.other-members-reports','data.inv.fieldNote.other-members-may-have-reported-the-same-or',
      ),
      hiddenFromYou('data.inv.field.how-the-team-groups-reports','data.inv.fieldNote.to-decide-whether-to-mute-a-person-or-pause-an',
      ),
    ],
  };
  return {
    key: 'reports',
    title: invCopy.reports.title,
    description: invCopy.reports.description(viewer.role === 'participant'),
    records: [
      othersDisclosure,
      ...(await reportRecords(hasMore ? reports.slice(0, DATA_PAGE_SIZE) : reports, deletedOnLeave, decryptContent)),
    ],
    note: invCopy.reports.note(total),
    pagination: { hasMore, cursor: hasMore ? encOffset(DATA_PAGE_SIZE) : null },
  };
}

async function reportRecords(
  reports: OwnReport[],
  deletedOnLeave: boolean,
  decryptContent: DecryptContent,
): Promise<DataRecord[]> {
  return Promise.all(
    reports.map(async (r) => {
      const meta = await decodeReportMeta(decryptContent, r.metaEnc);
      return {
      fields: [
        visible('data.inv.field.reason', REPORT_REASON_LABEL[r.reason] ?? r.reason),
        enc(visible('data.inv.field.reported-content-type', REPORT_KIND_LABEL[meta.snapshotKind] ?? meta.snapshotKind), 1),
        r.postWithheld
          ? enc(hiddenFromYou('data.inv.field.reported-content', 'data.inv.fieldNote.withheld-while-a-copyright-claim-is-open'), 1)
          : enc(
              visible(
                'data.inv.field.reported-content',
                r.snapshotBodyEnc ? await decryptContent(r.snapshotBodyEnc) : '',
                meta.snapshotFromReporter ? 'data.inv.fieldNote.sent-by-your-app-as-it-opened-the-message' : undefined,
              ),
              1,
            ),
        ...(meta.snapshotFromReporter && typeof meta.snapshotVerified === 'boolean'
          ? [
              enc(
                visible(
                  'data.inv.field.matched-what-the-writer-sent',
                  meta.snapshotVerified ? 'data.inv.fieldValue.yes' : 'data.inv.fieldValue.no',
                  'data.inv.fieldNote.checked-when-you-reported-it',
                ),
                1,
              ),
            ]
          : []),
        meta.authorWasLead === null
          ? notStored('data.inv.field.whether-the-author-was-running-the-initiative','data.inv.fieldNote.not-recorded-for-this-report-the-post-predates',
            )
          : enc(
              hiddenFromYou('data.inv.field.whether-the-author-was-running-the-initiative','data.inv.fieldNote.whether-the-person-you-reported-held',
              ),
              1,
            ),
        enc(visible('data.inv.field.your-note-to-the-team', r.noteEnc ? await decryptContent(r.noteEnc) : 'data.inv.fieldValue.none'), 1),
        visible('data.inv.field.status', r.status === 'resolved' ? 'data.inv.fieldValue.resolved': 'data.inv.fieldValue.under-review'),
        ...(r.status === 'resolved' && meta.resolution ? [enc(visible('data.inv.field.outcome', reportOutcome(meta.resolution)), 1)] : []),
        visible('data.inv.field.reported', r.createdAt),
        ...(r.resolvedAt ? [visible('data.inv.field.resolved', r.resolvedAt)] : []),
        r.hasAdminNote
          ? hiddenFromYou('data.inv.field.teams-private-note','data.inv.fieldNote.the-team-has-attached-an-internal-note-to-this',
            )
          : notStored('data.inv.field.teams-private-note', 'data.inv.fieldNote.the-team-has-not-attached-an-internal-note-to-2'),
      ],
      deletedOnLeave,
      };
    }),
  );
}

async function pageReports(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
  km: ContentDecryptor,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const reports = await listOwnReports(db, { reporterParticipantId: viewer.participantId }, km, { limit: opts.limit + 1, offset });
  const hasMore = reports.length > opts.limit;
  return {
    records: await reportRecords(hasMore ? reports.slice(0, opts.limit) : reports, viewer.role === 'participant', decryptContent),
    hasMore,
    cursor: hasMore ? encOffset(offset + opts.limit) : null,
  };
}

// Shared documents and edit suggestions. Every member sees the group's documents, and readers of the
// Verified chat also the ones shared only with verified members. The main organizer sees every pending
// suggestion, and anyone else only their own. A sealed document or suggestion is not quoted.
async function documentsPage(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  opts: { limit: number; offset: number },
): Promise<{ records: DataRecord[]; total: number }> {
  const isOrganizer = viewer.role === 'organizer';
  const readsVerified = viewer.verifiedChat === 'reader';
  const docTotal = await countRows(db, `select count(*) as count from documents where initiative_id = $1 and (audience = 'all' or $2)`, [initiativeId, readsVerified]);
  const sugTotal = await countRows(
    db,
    isOrganizer
      ? 'select count(*) as count from document_suggestions where initiative_id = $1'
      : 'select count(*) as count from document_suggestions where initiative_id = $1 and suggester_participant_id = $2',
    isOrganizer ? [initiativeId] : [initiativeId, viewer.subjectId],
  );
  const docSkip = Math.min(opts.offset, docTotal);
  const docTake = Math.max(0, Math.min(opts.limit, docTotal - docSkip));
  const sugSkip = Math.max(0, opts.offset - docTotal);
  const sugTake = Math.max(0, opts.limit - docTake);
  const records = await documentRecordsSlice(db, initiativeId, viewer, decryptContent, {
    docSkip,
    docTake,
    sugSkip,
    sugTake,
  });
  return { records, total: docTotal + sugTotal };
}

async function buildDocumentsCategory(db: Pool, initiativeId: string, viewer: InventoryViewer, decryptContent: DecryptContent): Promise<DataCategory> {
  const isOrganizer = viewer.role === 'organizer';
  const page = await documentsPage(db, initiativeId, viewer, decryptContent, { limit: DATA_PAGE_SIZE, offset: 0 });
  const hasMore = page.total > DATA_PAGE_SIZE;
  const othersDisclosure = isOrganizer ? [] : othersSuggestionsDisclosure();
  const verifiedDocs = viewer.verifiedChat === 'outside'
    ? await countRows(db, `select count(*) as count from documents where initiative_id = $1 and audience = 'verified'`, [initiativeId])
    : 0;
  const verifiedDocsWithheld: DataRecord[] = viewer.verifiedChat === 'outside'
    ? [{
        title: invCopy.documents.verifiedWithheldTitle,
        fields: [
          enc(
            hiddenFromYou('data.inv.field.verified-documents', {
              key: 'data.inv.fieldNote.documents-shared-only-with-verified-members',
              params: { count: verifiedDocs },
            }),
            1,
          ),
        ],
      }]
    : [];
  return {
    key: 'documents',
    title: invCopy.documents.title,
    description: invCopy.documents.description(isOrganizer),
    records: [...othersDisclosure, ...verifiedDocsWithheld, ...page.records],
    note: invCopy.documents.note(page.total, isOrganizer),
    pagination: { hasMore, cursor: hasMore ? encOffset(DATA_PAGE_SIZE) : null },
  };
}

async function pageDocuments(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  opts: { limit: number; cursor: string | null },
  decryptContent: DecryptContent,
): Promise<CategoryPage> {
  const offset = decOffset(opts.cursor);
  const page = await documentsPage(db, initiativeId, viewer, decryptContent, { limit: opts.limit, offset });
  const hasMore = offset + opts.limit < page.total;
  return { records: page.records, hasMore, cursor: hasMore ? encOffset(offset + opts.limit) : null };
}

async function documentRecordsSlice(
  db: Pool,
  initiativeId: string,
  viewer: InventoryViewer,
  decryptContent: DecryptContent,
  slice: { docSkip: number; docTake: number; sugSkip: number; sugTake: number },
): Promise<DataRecord[]> {
  const isOrganizer = viewer.role === 'organizer';
  const cap = slice.docTake;

  const docRows = cap === 0 ? [] : (
    await db.query<{ id: string; title_enc: Buffer; body_enc: Buffer; version: number; created_at: Date; updated_at: Date; audience: 'all' | 'verified'; text_sealed: boolean }>(
      `select id, title_enc, body_enc, version, created_at, updated_at, audience, text_sealed from documents
        where initiative_id = $1 and (audience = 'all' or $4) order by created_at desc limit $2 offset $3`,
      [initiativeId, cap, slice.docSkip, viewer.verifiedChat === 'reader'],
    )
  ).rows;
  const docRecords: DataRecord[] = await Promise.all(
    docRows.map(async (d) => {
      const sealedHere = d.text_sealed ? sealedNote(d.audience) : null;
      const title = sealedHere ? null : await decryptContent(d.title_enc);
      const body = sealedHere ? null : await decryptContent(d.body_enc);
      const sealedTitle = sealedHere ? await decryptContent(d.title_enc).catch(() => null) : null;
      const sealedBody = sealedHere ? await decryptContent(d.body_enc).catch(() => null) : null;
      const channel = d.audience === 'verified' ? ('verified' as const) : ('all' as const);
      const titleOpening: SealedOpening | null = sealedTitle
        ? { form: 'text', sealed: sealedTitle, purpose: 'document-title', channel, binding: { author: '', parent: null, place: '' } }
        : null;
      return {
        title: title ?? invCopy.documents.sealedTitle,
        fields: [
          sealedHere
            ? (titleOpening ? openable(enc(hiddenFromYou('data.inv.field.title', sealedHere), 1), titleOpening) : enc(hiddenFromYou('data.inv.field.title', sealedHere), 1))
            : enc(visible('data.inv.field.title', title!), 1),
          sealedHere
            ? (titleOpening && sealedBody
              ? openable(enc(hiddenFromYou('data.inv.field.contents-markdown', sealedHere), 1), {
                  form: 'text', sealed: sealedBody, purpose: 'document-body', channel, binding: { author: '', parent: null, place: '' }, parentFrom: titleOpening,
                })
              : enc(hiddenFromYou('data.inv.field.contents-markdown', sealedHere), 1))
            : enc(visible('data.inv.field.contents-markdown', body!), 1),
          visible('data.inv.field.revision', String(d.version)),
          dateField('data.inv.field.created', d.created_at),
          dateField('data.inv.field.last-edited', d.updated_at),
          visible(
            'data.inv.field.visibility',
            d.audience === 'verified' ? 'data.inv.fieldValue.verified-members-and-the-organizing-team' : 'data.inv.fieldValue.shared-with-everyone',
          ),
        ],
      };
    }),
  );

  const sugParams: unknown[] = [initiativeId];
  let sugScope = '';
  if (!isOrganizer) {
    sugScope = 'and s.suggester_participant_id = $2';
    sugParams.push(viewer.subjectId);
  }
  sugParams.push(slice.sugTake, slice.sugSkip);
  const sugRows = slice.sugTake === 0 ? [] : (
    await db.query<{
      proposed_body_enc: Buffer; note_enc: Buffer | null; base_body_enc: Buffer | null; base_version: number; created_at: Date;
      suggester_username_enc: Buffer | null; text_sealed: boolean; audience: 'all' | 'verified'; author_key_enc: Buffer | null; franking_tags_enc: Buffer | null;
      suggester_handle: string | null; document_title_enc: Buffer;
    }>(
      `select s.proposed_body_enc, s.note_enc, s.base_body_enc, s.base_version, s.created_at, p.username_enc as suggester_username_enc,
              s.text_sealed, d.audience, s.author_key_enc, s.franking_tags_enc, p.handle as suggester_handle, d.title_enc as document_title_enc
       from document_suggestions s left join participants p on p.id = s.suggester_participant_id
       join documents d on d.id = s.document_id
       where s.initiative_id = $1 ${sugScope} order by s.created_at desc limit $${sugParams.length - 1} offset $${sugParams.length}`,
      sugParams,
    )
  ).rows;
  const suggestionRecords: DataRecord[] = await Promise.all(
    sugRows.map(async (s) => {
      const suggesterUsername = await decryptName(decryptContent, s.suggester_username_enc);
      const envelope = s.text_sealed && s.author_key_enc !== null;
      const sealedHere = s.text_sealed ? sealedNote(s.audience) : null;
      if (envelope) {
        const authorKey = await decryptContent(s.author_key_enc!).catch(() => null);
        const tags = s.franking_tags_enc
          ? await decryptContent(s.franking_tags_enc).then((raw) => JSON.parse(raw) as { proposal: string; base?: string; note?: string }).catch(() => ({ proposal: '' }))
          : null;
        return {
          title: invCopy.documents.suggestionTitle(isOrganizer, suggesterUsername),
          fields: [
            await (async () => {
              const field = enc(hiddenFromYou('data.inv.field.proposed-text-markdown', tags
                ? 'data.inv.fieldNote.written-before-sealing-sealed-later-together-with-its-note'
                : 'data.inv.fieldNote.sealed-on-the-writers-device-together-with-its-note'), 1);
              const [envelope, title] = await Promise.all([
                decryptContent(s.proposed_body_enc).catch(() => null),
                decryptContent(s.document_title_enc).catch(() => null),
              ]);
              const channel = s.audience === 'verified' ? ('verified' as const) : ('all' as const);
              return envelope && title && authorKey && s.suggester_handle && readsChannelNow(viewer, s.audience)
                ? openable(field, {
                    form: 'suggestion', sealed: envelope, handle: s.suggester_handle, authorKey, channel,
                    document: { form: 'text', sealed: title, purpose: 'document-title', channel, binding: { author: '', parent: null, place: '' } },
                    ...(tags ? { history: s.created_at.toISOString(), frankingTags: tags } : {}),
                  })
                : field;
            })(),
            enc(authorKey
              ? visible('data.inv.field.the-key-it-was-written-with', authorKey, authorKeyNote(tags !== null))
              : hiddenFromYou('data.inv.field.the-key-it-was-written-with', authorKeyNote(tags !== null)), 1),
            visible('data.inv.field.document-version-you-edited', String(s.base_version)),
            dateField('data.inv.field.suggested', s.created_at),
            ...(tags ? [enc(hiddenFromYou('data.inv.field.check-of-its-words', 'data.inv.fieldNote.made-on-a-device-of-the-organizing-team-when'), 1)] : []),
          ],
          deletedOnLeave: !isOrganizer,
        };
      }
      return {
        title: invCopy.documents.suggestionTitle(isOrganizer, suggesterUsername),
        fields: [
          sealedHere
            ? enc(hiddenFromYou('data.inv.field.proposed-text-markdown', sealedHere), 1)
            : enc(visible('data.inv.field.proposed-text-markdown', await decryptContent(s.proposed_body_enc)), 1),
          sealedHere && s.note_enc
            ? enc(hiddenFromYou('data.inv.field.note-to-the-organizer', sealedHere), 1)
            : enc(visible('data.inv.field.note-to-the-organizer', s.note_enc ? await decryptContent(s.note_enc) : 'data.inv.fieldValue.none'), 1),
          sealedHere && s.base_body_enc
            ? enc(hiddenFromYou('data.inv.field.document-text-you-edited-from', sealedHere), 1)
            : enc(visible('data.inv.field.document-text-you-edited-from', s.base_body_enc ? await decryptContent(s.base_body_enc) : 'data.inv.fieldValue.not-recorded-2'), 1),
          visible('data.inv.field.document-version-you-edited', String(s.base_version)),
          dateField('data.inv.field.suggested', s.created_at),
        ],
        deletedOnLeave: !isOrganizer,
      };
    }),
  );

  return [...docRecords, ...suggestionRecords];
}

function othersSuggestionsDisclosure(): DataRecord[] {
  return [
    {
      title: invCopy.documents.othersSuggestionsTitle,
      fields: [
        hiddenFromYou('data.inv.field.other-members-suggestions','data.inv.fieldNote.other-members-may-have-suggested-edits-too',
        ),
      ],
    },
  ];
}

// The viewer's own sessions: how many can still be used, how many sign-in records are kept, and their
// newest session's times. Session tokens are kept only as hashes, and each signed-in device's unlock value
// is listed without being shown.
async function buildSessionsCategory(db: Pool, initiativeId: string, viewer: InventoryViewer): Promise<DataCategory> {
  const active = await countRows(
    db,
    `select count(*) as count from refresh_tokens
     where initiative_id = $1 and subject_type = $2 and subject_id = $3
       and revoked_at is null and expires_at > now()
       and created_at > now() - ($4::bigint * interval '1 millisecond')`,
    [initiativeId, viewer.role, viewer.subjectId, REFRESH_IDLE_TIMEOUT_MS],
  );
  const stored = await countRows(
    db,
    `select count(*) as count from refresh_tokens
     where initiative_id = $1 and subject_type = $2 and subject_id = $3`,
    [initiativeId, viewer.role, viewer.subjectId],
  );
  const { rows: sessionRows } = await db.query<{ created_at: Date; expires_at: Date; revoked_at: Date | null }>(
    `select created_at, expires_at, revoked_at from refresh_tokens
      where initiative_id = $1 and subject_type = $2 and subject_id = $3
      order by created_at desc limit 1`,
    [initiativeId, viewer.role, viewer.subjectId],
  );
  const newest = sessionRows[0];
  const deletedOnLeave = viewer.role === 'participant';
  const unlockValues = await countRows(
    db,
    `select count(*) as count from refresh_tokens
     where initiative_id = $1 and subject_type = $2 and subject_id = $3 and unlock_secret is not null`,
    [initiativeId, viewer.role, viewer.subjectId],
  );
  return {
    key: 'sessions',
    title: invCopy.sessions.title,
    description: invCopy.sessions.description,
    records: [
      {
        fields: [
          {
            ...visible('data.inv.field.your-active-sessions', String(active),
              'data.inv.fieldNote.sessions-that-can-still-be-used-right-now'),
            deletedOnLeave,
          },
          {
            ...visible('data.inv.field.sign-in-records-kept', String(stored),
              'data.inv.fieldNote.a-row-is-kept-for-each-sign-in-until-it-expires'),
            deletedOnLeave,
          },
          oneWay('data.inv.field.session-tokens', 'data.inv.fieldNote.stored-only-as-hashes-no-one-can-reverse-never'),
          unlockValues > 0
            ? { ...hiddenFromYou(SESSION_UNLOCK_LABEL, 'data.inv.fieldNote.for-each-signed-in-device-a-value-that-opens'), deletedOnLeave }
            : notStored(SESSION_UNLOCK_LABEL, 'data.inv.fieldNote.made-when-you-next-sign-in'),
          hiddenFromYou('data.inv.field.other-members-sessions', 'data.inv.fieldNote.every-member-has-login-sessions-stored-the'),
          {
            ...dateField('data.inv.field.newest-session-last-used',
              newest?.created_at ?? null,'data.inv.fieldNote.sessions-rotate-on-every-refresh-so-the-moment',
            ),
            deletedOnLeave,
          },
          { ...dateField('data.inv.field.newest-session-expires', newest?.expires_at ?? null), deletedOnLeave },
          {
            ...dateField('data.inv.field.newest-session-signed-out',
              newest?.revoked_at ?? null,'data.inv.fieldNote.set-when-a-session-is-signed-out-or-revoked',
            ),
            deletedOnLeave,
          },
        ],
      },
    ],
  };
}

export interface KeyViewRow {
  categoryKey: string;
  categoryTitle: Copy;
  field: DataField;
}

export interface KeyViewPage {
  rows: KeyViewRow[];
  hasMore: boolean;
  cursor: string | null;
  total: number;
}

function encKeyCursor(categoryIndex: number, inner: string | null, skip: number, total: number): string {
  return `kv:${categoryIndex}:${inner ? encodeURIComponent(inner) : '_'}:${skip}:${total}`;
}
function decKeyCursor(
  cursor: string | null,
): { categoryIndex: number; inner: string | null; skip: number; total: number | null } {
  const m = cursor ? /^kv:(\d+):(.*):(\d+):(\d+)$/.exec(cursor) : null;
  if (!m) return { categoryIndex: 0, inner: null, skip: 0, total: null };
  return {
    categoryIndex: Number(m[1]),
    inner: m[2] === '_' ? null : decodeURIComponent(m[2] ?? ''),
    skip: Number(m[3]),
    total: Number(m[4]),
  };
}

// Every field one key protects, across all sections. It is built from the same per-viewer sections, so it
// shows nothing a section would withhold.
export async function buildKeyViewPage(
  db: Pool,
  initiative: Initiative,
  viewer: InventoryViewer,
  keyNum: 1 | 2 | 'e2ee',
  opts: { limit: number; cursor: string | null },
  mediaUploadsEnabled: boolean,
  km: ContentDecryptor,
): Promise<KeyViewPage> {
  const inventory = await buildDataInventory(db, initiative, viewer, mediaUploadsEnabled, km);
  const categories = inventory.categories;
  const start = decKeyCursor(opts.cursor);

  const matching = (records: DataRecord[], cat: DataCategory): KeyViewRow[] =>
    records.flatMap((record) =>
      record.fields
        .filter((f) => (keyNum === 'e2ee' ? f.sealed === true : f.encKey === keyNum || f.fingerprintKey === keyNum))
        .map((field) => ({ categoryKey: cat.key, categoryTitle: cat.title, field })),
    );

  let total = start.total ?? 0;
  for (const cat of start.total === null ? categories : []) {
    total += matching(cat.records, cat).length;
    let cursor = cat.pagination?.cursor ?? null;
    let hasMore = cat.pagination?.hasMore ?? false;
    while (hasMore && cursor) {
      const page = await getCategoryPage(db, initiative, viewer, cat.key, { limit: DATA_PAGE_SIZE, cursor }, mediaUploadsEnabled, km);
      if (!page) break;
      total += matching(page.records, cat).length;
      cursor = page.cursor;
      hasMore = page.hasMore;
    }
  }

  const rows: KeyViewRow[] = [];
  for (let i = Math.max(0, start.categoryIndex); i < categories.length; i += 1) {
    const cat = categories[i]!;
    let inner: string | null = i === start.categoryIndex ? start.inner : null;
    let skip = i === start.categoryIndex ? start.skip : 0;
    let records: DataRecord[] = inner === null ? cat.records : [];
    let pageHasMore = cat.pagination?.hasMore ?? false;
    let pageCursor = cat.pagination?.cursor ?? null;
    if (inner !== null) {
      const page = await getCategoryPage(db, initiative, viewer, cat.key, { limit: DATA_PAGE_SIZE, cursor: inner }, mediaUploadsEnabled, km);
      records = page?.records ?? [];
      pageHasMore = page?.hasMore ?? false;
      pageCursor = page?.cursor ?? null;
    }

    for (;;) {
      const found = matching(records, cat).slice(skip);
      for (const row of found) {
        if (rows.length === opts.limit) {
          return { rows, hasMore: true, cursor: encKeyCursor(i, inner, skip, total), total };
        }
        rows.push(row);
        skip += 1;
      }
      if (!pageHasMore || !pageCursor) break;
      inner = pageCursor;
      skip = 0;
      const page = await getCategoryPage(db, initiative, viewer, cat.key, { limit: DATA_PAGE_SIZE, cursor: inner }, mediaUploadsEnabled, km);
      records = page?.records ?? [];
      pageHasMore = page?.hasMore ?? false;
      pageCursor = page?.cursor ?? null;
    }
  }
  return { rows, hasMore: false, cursor: null, total };
}
