// The operator console's calls: metrics, system health, the approval screen, the support inbox, reports,
// broadcasts, the team chat and the team roster. Reports and support threads name members only by opaque
// handles and references.
import { apiFetch, type Fetcher } from './client';
import { withRefreshLock } from './refreshLock';
import type { Broadcast, BroadcastLevel, SupportMessage } from './types';
import { supportThreadQuery, type SupportThreadPageOpts } from './support';
import type { SearchCursor, SearchPage } from './search';
import type { Language } from '../i18n/language';

// Platform-wide counts for the operators, never per member.
export interface AdminInitiativeActivity {
  gatheringOnly: number;
  strikeScheduled: number;
  strikeUnderway: number;
  meetingScheduled: number;
  unionDriveActive: number;
  existingUnion: number;
}

export interface AdminInitiativeMetrics {
  total: number;
  createdLast24h: number;
  createdLast7d: number;
  withExistingUnion: number;
  unionDrivesStarted: number;
  nearingAutoDelete: number;
  activity: AdminInitiativeActivity;
  byVerificationMethod: Record<string, number>;
  byIndustry: Record<string, number>;
}

export interface AdminParticipantMetrics {
  total: number;
  newLast24h: number;
  newLast7d: number;
  notifyOptIn: Record<'none' | 'email' | 'phone', number>;
  organizerSeats?: number;
  accountsEver?: number;
}

export interface AdminCoOrganizerMetrics {
  initiativesWithCoOrganizers: number;
  accepted: number;
  pending: number;
  declined: number;
}

export interface AdminEngagementMetrics {
  posts: number;
  polls: number;
  strikesScheduled: number;
  meetingsScheduled: number;
  strikeCommitments: number;
  meetingCommitments: number;
  pledges: number;
}

export interface AdminUsageMetrics {
  initiatives: AdminInitiativeMetrics;
  participants: AdminParticipantMetrics;
  coOrganizers?: AdminCoOrganizerMetrics;
  engagement: AdminEngagementMetrics;
  generatedAt: string;
}

export interface AdminQueueHealth {
  name: string;
  reachable: boolean;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  oldestWaitingAgeMs: number | null;
  stuck: boolean;
}

export interface AdminErrorRate {
  route: string;
  statusClass: string;
  count: number;
}

export interface AdminSystemHealth {
  db: 'ok' | 'down';
  redis: 'ok' | 'down';
  queues: AdminQueueHealth[];
  errorRates: AdminErrorRate[];
  uptimeSeconds: number;
  version: string;
  generatedAt: string;
}

// The operator sign-in sends a username, password and one-time code. It and refresh run under the
// operators' own lock.
export function adminLogin(body: { username: string; password: string; totp: string }): Promise<{ accessToken: string }> {
  return withRefreshLock(() => apiFetch('/admin/login', { body }), 'cva-admin-refresh');
}

export function adminRefresh(): Promise<{ accessToken: string }> {
  return apiFetch('/admin/refresh', { method: 'POST' });
}

export function adminLogout(): Promise<void> {
  return apiFetch<void>('/admin/logout', { method: 'POST' });
}

// The approval screen: an approver looks up a filed request by its reference and approves it. The
// reference travels in the request body, never in the address.
export interface ApproverIdentity {
  role: string | null;
  approverLabel: string | null;
}

export interface ApprovalRequestView {
  reference: string;
  action: string;
  target: string;
  caseRef: string;
  requestedBy: string | null;
  createdAt: string;
  expiresAt: string;
  approvalsSoFar: number;
  approvalsRequired: number;
}

export function fetchApproverIdentity(fetcher: Fetcher): Promise<ApproverIdentity> {
  return fetcher<ApproverIdentity>('/admin/approvals/me');
}

export function lookupApprovalRequest(fetcher: Fetcher, reference: string): Promise<ApprovalRequestView> {
  return fetcher<ApprovalRequestView>('/admin/approvals/lookup', { body: { reference } });
}

export function approveApprovalRequest(
  fetcher: Fetcher,
  reference: string,
): Promise<{ recorded: boolean; approvalsSoFar: number; approvalsRequired: number; expiresAt: string }> {
  return fetcher('/admin/approvals/approve', { body: { reference } });
}

export function fetchAdminMetrics(fetcher: Fetcher): Promise<AdminUsageMetrics> {
  return fetcher('/admin/metrics');
}

export function fetchAdminSystem(fetcher: Fetcher): Promise<AdminSystemHealth> {
  return fetcher('/admin/system');
}

// The request log's two reads: one page of the calls listed one by one, newest first, and the hourly
// counts of what signed-in members and organizers called.
export type RequestLogAnswer = 'all' | 'errors' | '4xx' | '5xx';

export interface RequestLogRow {
  time: string;
  call: string;
  status: number;
  tookMs: number | null;
  operator: boolean;
  unmatched: boolean;
}

export interface RequestLogPage {
  rows: RequestLogRow[];
  nextPageToken: string | null;
}

export interface RequestHour {
  hour: string;
  rows: { call: string; answer: string; count: number }[];
}

export function fetchRequestLog(
  fetcher: Fetcher,
  opts: { answer: RequestLogAnswer; operator: boolean; uptime: boolean; pageToken?: string | null },
): Promise<RequestLogPage> {
  const params = new URLSearchParams({ answer: opts.answer });
  if (opts.operator) params.set('operator', '1');
  if (opts.uptime) params.set('uptime', '1');
  if (opts.pageToken) params.set('pageToken', opts.pageToken);
  return fetcher<RequestLogPage>(`/admin/request-log?${params.toString()}`);
}

export function fetchRequestHours(fetcher: Fetcher): Promise<RequestHour[]> {
  return fetcher<{ hours: RequestHour[] }>('/admin/request-log/hourly').then((r) => r.hours);
}

export interface SiteDownloadHour {
  hour: string;
  bytes: number;
  partial: boolean;
}

// How much the website sent, per hour, for the last 7 days: never finer than the hour.
export function fetchSiteDownloads(fetcher: Fetcher): Promise<SiteDownloadHour[]> {
  return fetcher<{ hours: SiteDownloadHour[] }>('/admin/request-log/downloads').then((r) => r.hours);
}

// How often each avatar and emblem was chosen: counts that name nobody, which the server updates every
// five minutes.
export interface AppearancePickCounts {
  asOf: string;
  avatar: Record<string, number>;
  emblem: Record<string, number>;
}

export function fetchAppearanceCounts(fetcher: Fetcher): Promise<AppearancePickCounts> {
  return fetcher('/admin/metrics/appearance');
}

// The support inbox: each conversation by an opaque handle only, never who wrote or from which group.
// Search covers one open conversation at a time, with its words in the request body.
export interface AdminSupportConversation {
  handle: string;
  messageCount: number;
  lastAt: string;
  awaitingReply: boolean;
}

export function listSupportConversations(
  fetcher: Fetcher,
  opts?: { limit?: number; offset?: number },
): Promise<{ conversations: AdminSupportConversation[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.offset) params.set('offset', String(opts.offset));
  const qs = params.toString();
  return fetcher(`/admin/support${qs ? `?${qs}` : ''}`);
}

export function getSupportThread(fetcher: Fetcher, handle: string, opts?: SupportThreadPageOpts): Promise<SupportMessage[]> {
  return fetcher<{ messages: SupportMessage[] }>(`/admin/support/${encodeURIComponent(handle)}${supportThreadQuery(opts)}`).then((r) => r.messages);
}

export function searchSupportThread(
  fetcher: Fetcher,
  handle: string,
  params: { query: string; cursor?: SearchCursor | null },
): Promise<SearchPage> {
  return fetcher(`/admin/support/${encodeURIComponent(handle)}/search`, {
    body: { query: params.query, ...(params.cursor ? { cursor: params.cursor } : {}) },
  });
}

export function postSupportReply(fetcher: Fetcher, handle: string, body: string): Promise<SupportMessage> {
  return fetcher<{ message: SupportMessage }>(`/admin/support/${encodeURIComponent(handle)}/reply`, { body: { body } }).then((r) => r.message);
}

export async function editAdminSupportMessage(
  fetcher: Fetcher,
  handle: string,
  messageId: string,
  body: string,
): Promise<void> {
  await fetcher(
    `/admin/support/${encodeURIComponent(handle)}/messages/${encodeURIComponent(messageId)}/edit`,
    { body: { body } },
  );
}

export async function deleteAdminSupportMessage(
  fetcher: Fetcher,
  handle: string,
  messageId: string,
): Promise<void> {
  await fetcher(
    `/admin/support/${encodeURIComponent(handle)}/messages/${encodeURIComponent(messageId)}/delete`,
    { method: 'POST' },
  );
}

// The operator's own profile: the support name, avatar and emblem colour members see, and a real name and
// email for the other operators.
export interface AdminProfile {
  username: string;
  supportDisplayName: string | null;
  supportAvatar: string | null;
  supportEmblemColor: string | null;
  realName: string | null;
  contactEmail: string | null;
}

export function getAdminProfile(fetcher: Fetcher): Promise<AdminProfile> {
  return fetcher('/admin/profile');
}

// The signed-in operator's own notification email and choices.
export interface OperatorNotificationSettings {
  notifyEmail: string | null;
  notifyContactUs: boolean;
  notifyReports: boolean;
  summaryHour: number | null;
  summaryTimeZone: string | null;
  language: Language;
}

export function getNotificationSettings(fetcher: Fetcher): Promise<OperatorNotificationSettings> {
  return fetcher('/admin/notification-settings');
}

export function saveNotificationSettings(fetcher: Fetcher, settings: OperatorNotificationSettings): Promise<OperatorNotificationSettings> {
  return fetcher('/admin/notification-settings', { method: 'PUT', body: settings });
}

export function updateAdminProfile(
  fetcher: Fetcher,
  profile: Partial<{
    supportDisplayName: string | null;
    supportAvatar: string | null;
    supportEmblemColor: string | null;
    realName: string | null;
    contactEmail: string | null;
  }>,
): Promise<AdminProfile> {
  return fetcher('/admin/profile', { method: 'PATCH', body: profile });
}

export interface SupportAvatarTile {
  color: string;
  dataUri: string;
}

// An uploaded picture is turned into avatar tiles by the server and stored only when one is saved.
export function previewSupportAvatar(fetcher: Fetcher, imageBase64: string): Promise<{ tiles: SupportAvatarTile[] }> {
  return fetcher('/admin/support-avatar/preview', { method: 'POST', body: { imageBase64 } });
}

export function saveSupportAvatar(fetcher: Fetcher, imageBase64: string, color: string): Promise<AdminProfile> {
  return fetcher('/admin/support-avatar', { method: 'POST', body: { imageBase64, color } });
}

// Platform-wide messages to all members.
export function createBroadcast(
  fetcher: Fetcher,
  input: { body: string; level: BroadcastLevel; expiresAt: string | null },
): Promise<Broadcast> {
  return fetcher<{ broadcast: Broadcast }>('/admin/broadcasts', { body: input }).then((r) => r.broadcast);
}

export function listBroadcasts(
  fetcher: Fetcher,
  opts?: { limit?: number; offset?: number },
): Promise<{ broadcasts: Broadcast[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.offset) params.set('offset', String(opts.offset));
  const qs = params.toString();
  return fetcher(`/admin/broadcasts${qs ? `?${qs}` : ''}`);
}

export function setBroadcastActive(fetcher: Fetcher, id: string, active: boolean): Promise<Broadcast> {
  return fetcher<{ broadcast: Broadcast }>(`/admin/broadcasts/${id}`, { method: 'PATCH', body: { active } }).then(
    (r) => r.broadcast,
  );
}

// Reports, grouped by post: reasons, notes, a snapshot of the post and its enforcement state, with the
// author and the group only as opaque references.
export type ReportReason = 'illegal_csam' | 'illegal_other' | 'harassment' | 'copyright' | 'spam' | 'other';
export type ReportGroupStatus = 'open' | 'recheck' | 'escalated' | 'resolved';

export interface AdminReportGroup {
  ref: string;
  status: ReportGroupStatus;
  reasons: ReportReason[];
  notes: string[];
  reportCount: number;
  snapshotKind: string;
  snapshotBody: string;
  snapshotFromReporter?: boolean;
  snapshotVerified?: boolean;
  adminNote: string | null;
  resolution: string | null;
  firstReportedAt: string;
  lastReportedAt: string;
  frozen: boolean;
  postRemoved: boolean;
  authorMutable: boolean;
  authorMuted: boolean;
  postWithheld?: boolean;
  counterNoticeFiled?: boolean;
  counterNoticeAt?: string | null;
  authorIsLead: boolean;
  authorWasLead?: boolean | null;
  followup?: { replies: number; lastReplyAt: string | null; asked: boolean };
  takedown?: { replies: number; lastReplyAt: string | null; awaitingTeam: boolean };
  authorRef: string | null;
  initiativeRef: string | null;
  authorPostCount: number;
  initiativePostCount: number;
  organizerPostCount: number;
}

export function listReports(
  fetcher: Fetcher,
  opts?: {
    limit?: number;
    offset?: number;
    statuses?: ReportGroupStatus[];
    reasons?: ReportReason[];
    authorRef?: string;
    initiativeRef?: string;
    authorNull?: boolean;
    awaitingAuthor?: boolean;
  },
): Promise<{ reports: AdminReportGroup[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.offset) params.set('offset', String(opts.offset));
  if (opts?.statuses?.length) params.set('status', opts.statuses.join(','));
  if (opts?.reasons?.length) params.set('reason', opts.reasons.join(','));
  if (opts?.authorRef) params.set('authorRef', opts.authorRef);
  if (opts?.initiativeRef) params.set('initiativeRef', opts.initiativeRef);
  if (opts?.authorNull) params.set('authorNull', 'true');
  if (opts?.awaitingAuthor) params.set('awaitingAuthor', 'true');
  const qs = params.toString();
  return fetcher(`/admin/reports${qs ? `?${qs}` : ''}`);
}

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

export function listReportClusters(fetcher: Fetcher, by: 'author' | 'initiative'): Promise<{ clusters: AdminReportCluster[] }> {
  return fetcher(`/admin/reports/clusters?by=${by}`);
}

export interface AdminQueueCounts {
  openReports: number;
  awaitingSupport: number;
  frozenInitiatives: number;
  awaitingAuthorReply: number;
}

export function fetchQueueCounts(fetcher: Fetcher): Promise<AdminQueueCounts> {
  return fetcher('/admin/queue-counts');
}

// Resolving a report can remove the post, which deletes it, withhold it, which keeps it and can be undone,
// and mute its author.
export function resolveReport(
  fetcher: Fetcher,
  ref: string,
  actions: {
    removePost?: boolean;
    withholdPost?: boolean;
    withholdNote?: string;
    copyrightConfirmed?: boolean;
    muteAuthor?: boolean;
  },
): Promise<{
  ok: true;
  authorNotified?: boolean;
}> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/resolve`, { body: actions });
}

export function restoreWithheldReportPost(fetcher: Fetcher, ref: string): Promise<{ ok: true; restored: boolean }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/restore-post`, { body: {} });
}

// Records that the author filed a counter-notice, which keeps the withheld post from being deleted.
export function recordReportCounterNotice(fetcher: Fetcher, ref: string): Promise<{ ok: true; marked: boolean }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/counter-notice`, { body: {} });
}

// Removes the reported post's author from their group, deleting their account as if they had left. Refused
// for the organizer.
export function removeReportedAuthor(fetcher: Fetcher, ref: string): Promise<{ ok: true }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/remove-author`, { body: {} });
}

export function unmuteReportedAuthor(fetcher: Fetcher, ref: string): Promise<{ ok: true }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/unmute-author`, { body: {} });
}

// Pauses or resumes all posting in the reported post's group.
export function setReportInitiativeFrozen(
  fetcher: Fetcher,
  ref: string,
  frozen: boolean,
): Promise<{ ok: true; reportEscalationSkipped?: 'preserved' }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/freeze`, { body: { frozen } });
}

export interface ReportEnforcementState {
  frozen: boolean;
  postRemoved: boolean;
  authorMutable: boolean;
  authorMuted: boolean;
  postWithheld?: boolean;
  counterNoticeFiled?: boolean;
  counterNoticeAt?: string | null;
  authorIsLead: boolean;
}

export function getReportStatus(fetcher: Fetcher, ref: string): Promise<ReportEnforcementState> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/status`);
}

export function getReportGroup(fetcher: Fetcher, ref: string): Promise<AdminReportGroup> {
  return fetcher<{ report: AdminReportGroup }>(`/admin/reports/${encodeURIComponent(ref)}`).then((r) => r.report);
}

// The operators' private notes on a report or a conversation.
export function saveReportNote(fetcher: Fetcher, ref: string, note: string): Promise<{ ok: true }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/note`, { method: 'PATCH', body: { note } });
}

export function getSupportNote(fetcher: Fetcher, handle: string): Promise<{ note: string }> {
  return fetcher(`/admin/support/${encodeURIComponent(handle)}/note`);
}

export function saveSupportNote(fetcher: Fetcher, handle: string, note: string): Promise<{ ok: true }> {
  return fetcher(`/admin/support/${encodeURIComponent(handle)}/note`, { method: 'PATCH', body: { note } });
}

// The operators' own chat. Its links carry only opaque handles and references.
export interface OperatorChatAuthor {
  adminId: string | null;
  displayName: string;
  avatar: string | null;
  emblemColor?: string | null;
}

export interface OperatorChatReplyRef {
  id: string;
  author: OperatorChatAuthor;
  createdAt: string;
}

export interface OperatorChatMessage {
  id: string;
  body: string;
  createdAt: string;
  author: OperatorChatAuthor;
  own: boolean;
  replyTo: OperatorChatReplyRef | null;
  replyCount: number;
  mentions?: string[];
}

export function listOperatorChatReferences(fetcher: Fetcher) {
  return fetcher<{
    entries: { messageId: string; createdAt: string; kind: 'reply' | 'mention' }[];
    total: number;
    dismissedAt: string | null;
  }>('/admin/operator-chat/references');
}

export function dismissOperatorChatReferences(fetcher: Fetcher) {
  return fetcher<{ entries: []; total: number }>('/admin/operator-chat/references/dismiss', { body: {} });
}

export function listOperatorChat(
  fetcher: Fetcher,
  opts?: {
    limit?: number;
    before?: { createdAt: string; id: string };
    after?: { createdAt: string; id: string };
  },
): Promise<OperatorChatMessage[]> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.before) {
    params.set('beforeCreatedAt', opts.before.createdAt);
    params.set('beforeId', opts.before.id);
  }
  if (opts?.after) {
    params.set('afterCreatedAt', opts.after.createdAt);
    params.set('afterId', opts.after.id);
  }
  const qs = params.toString();
  return fetcher<{ messages: OperatorChatMessage[] }>(`/admin/operator-chat${qs ? `?${qs}` : ''}`).then((r) => r.messages);
}

export function postOperatorChat(fetcher: Fetcher, body: string, replyToId?: string): Promise<{ ok: true; id: string }> {
  return fetcher(`/admin/operator-chat`, { body: replyToId ? { body, replyToId } : { body } });
}

export function searchOperatorChat(
  fetcher: Fetcher,
  params: { query: string; cursor?: SearchCursor | null },
): Promise<SearchPage> {
  return fetcher(`/admin/operator-chat/search`, {
    body: { query: params.query, ...(params.cursor ? { cursor: params.cursor } : {}) },
  });
}

export function getOperatorChatMessage(fetcher: Fetcher, id: string): Promise<OperatorChatMessage> {
  return fetcher<{ message: OperatorChatMessage }>(`/admin/operator-chat/${id}`).then((r) => r.message);
}

export function getOperatorChatReplies(fetcher: Fetcher, id: string): Promise<OperatorChatMessage[]> {
  return fetcher<{ messages: OperatorChatMessage[] }>(`/admin/operator-chat/${id}/replies`).then((r) => r.messages);
}

export type OperatorBookmarkScope = 'private' | 'shared';

export interface OperatorBookmark {
  messageId: string;
  name: string;
  scope: OperatorBookmarkScope;
  mine: boolean;
  highPriority: boolean;
}

export function listOperatorChatBookmarks(fetcher: Fetcher): Promise<OperatorBookmark[]> {
  return fetcher<{ bookmarks: OperatorBookmark[] }>(`/admin/operator-chat/bookmarks`).then((r) => r.bookmarks);
}

export function setOperatorChatBookmark(
  fetcher: Fetcher,
  messageId: string,
  name: string,
  scope: OperatorBookmarkScope,
  highPriority = false,
): Promise<{ bookmark: OperatorBookmark }> {
  return fetcher(`/admin/operator-chat/${messageId}/bookmark`, { body: { name, scope, highPriority } });
}

export function removeOperatorChatBookmark(fetcher: Fetcher, messageId: string, scope: OperatorBookmarkScope): Promise<{ removed: boolean }> {
  return fetcher(`/admin/operator-chat/${messageId}/bookmark/delete`, { body: { scope } });
}

export function editOperatorChat(fetcher: Fetcher, id: string, body: string): Promise<{ ok: true }> {
  return fetcher(`/admin/operator-chat/${id}`, { method: 'PATCH', body: { body } });
}

export function deleteOperatorChat(fetcher: Fetcher, id: string): Promise<void> {
  return fetcher(`/admin/operator-chat/${id}`, { method: 'DELETE' });
}

// The operator roster: each operator's public name and avatar, and a real name and email for the team.
export interface TeamMember {
  adminId: string | null;
  displayName: string;
  avatar: string | null;
  emblemColor?: string | null;
  realName: string | null;
  contactEmail: string | null;
  revoked?: boolean;
  role: 'operator' | 'approver';
}

export function listTeam(fetcher: Fetcher): Promise<TeamMember[]> {
  return fetcher<{ members: TeamMember[] }>('/admin/team').then((r) => r.members);
}

// A question to the reporters goes to all of them at once, and their answers come back merged, so no
// single reporter can be picked out. Only a count of deliveries is returned.
export function askReporters(fetcher: Fetcher, ref: string, body: string): Promise<{ delivered: number }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/ask`, { body: { body } });
}

export function fetchReportFollowup(fetcher: Fetcher, ref: string, before?: string): Promise<{ messages: SupportMessage[]; earlier?: string | null }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/followup${before ? `?before=${encodeURIComponent(before)}` : ''}`);
}

// The conversation with the author of a withheld post, kept apart from the reporters'.
export function fetchReportTakedown(fetcher: Fetcher, ref: string, before?: string): Promise<{ messages: SupportMessage[]; earlier?: string | null }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/takedown${before ? `?before=${encodeURIComponent(before)}` : ''}`);
}

export function replyToTakedownAuthor(fetcher: Fetcher, ref: string, body: string): Promise<{ message: SupportMessage }> {
  return fetcher(`/admin/reports/${encodeURIComponent(ref)}/takedown`, { body: { body } });
}
