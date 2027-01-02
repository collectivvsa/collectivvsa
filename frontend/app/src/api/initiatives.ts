// The group calls: the summary and the public preview, the Data tab, creating a group, events and their
// records, pledges, the organizer's settings and recovery, moving the organizer seat, and the join
// blocklist.
import { API_BASE_URL, apiFetch, type Fetcher } from './client';
import { withRefreshLock } from './refreshLock';
import type { WordKind } from './auth';
import { sealedNameBody } from './sealedNameBody';
import type { NamedSecondHalf } from '../crypto/secondHalf';
import type { RecoveryKeysBody } from './types';
import { noteTakenBack, withOwnCount, withOwnCounts } from './ownCounts';
import type {
  ParticipationEntry,
  SplitCount,
  BlockedEmailEntry,
  CloseInitiativeResult,
  CreatedInitiativeResult,
  OrganizerKeysBody,
  DataCategoryPage,
  DataKeyNum,
  DataKeyViewPage,
  DataInventory,
  EmailStartResult,
  EstimatedUnitSizeResult,
  IndustryResult,
  PledgeResult,
  StartUnionDriveResult,
  InitiativePreview,
  InitiativeSummary,
  MeetingCommitmentResult,
  NotifyChannels,
  Post,
  ScheduleMeetingResult,
  ScheduleStrikeResult,
  SsoProvider,
  StrikeCommitmentResult,
  VerificationMethod,
  SealedName,
} from './types';

export interface EndStrikeResult {
  status: string;
  post: Post;
}

export interface EndMeetingResult {
  post: Post;
}

// The full summary, for a signed-in member of the group.
export async function getInitiative(initiativeId: string, fetcher: Fetcher) {
  const summary = await fetcher<InitiativeSummary>(`/initiatives/${initiativeId}`);
  return summary ? withOwnCounts(summary) : summary;
}

// The public preview for the join screen, asked for with no access token: the work domain, the sign-in
// method and the title. The second part of a changed invite code goes in the request's body, not its address.
export function getInitiativePreview(initiativeId: string, inviteEnding: string | null = null) {
  return inviteEnding === null
    ? apiFetch<InitiativePreview>(`/initiatives/${initiativeId}`)
    : apiFetch<InitiativePreview>(`/initiatives/${initiativeId}/join-preview`, { body: { inviteEnding } });
}

// The Data tab: what is stored about the group and its members, prepared by the server for the viewer, in
// pages.
export function getInitiativeData(fetcher: Fetcher, initiativeId: string) {
  return fetcher<DataInventory>(`/initiatives/${initiativeId}/data`);
}

export function getInitiativeDataCategory(fetcher: Fetcher, initiativeId: string, key: string, cursor?: string | null) {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return fetcher<DataCategoryPage>(`/initiatives/${initiativeId}/data/category/${key}${qs}`);
}

// Creating a group starts with a draft: the title, work domain and sign-in method, the attestations and
// the policy version shown. The group is made only once the organizer proves a work address or account.
export function createInitiativeDraft(params: {
  title: string;
  domain: string;
  verificationMethod: VerificationMethod;
  hasExistingUnion: boolean;
  codeIsEnough?: true;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
}) {
  return apiFetch<{ draftToken: string }>('/initiatives/draft', { body: params });
}

// The policy version in force and the SHA-256 of each language's text. A signed-in app asks with its access
// token, so the server's request log counts the call per hour instead of listing when it was made.
export function getPolicyVersion(fetcher: Fetcher = apiFetch) {
  return fetcher<{
    version: string;
    textSha256: string;
    texts?: Record<string, string>;
    effectiveDate?: string | null;
    inEffect?: boolean | null;
  }>('/policy');
}

// Proving a work address for a new group: the address is sent to get a code, then the code with the
// credential made in the browser.
export function startOrganizerEmail(params: { draftToken: string; email: string }) {
  return apiFetch<EmailStartResult>('/auth/organizer/email/start', { body: params });
}

export function confirmOrganizerEmail(params: { challengeId: string; code: string; organizerCredential?: OrganizerKeysBody }) {
  return withRefreshLock(() => apiFetch<CreatedInitiativeResult>('/auth/organizer/email/confirm', { body: params }));
}

// Or by sending four words from the work address: no address is sent, the server reads it from the signed
// message.
export function startOrganizerSent(params: { draftToken: string; lang: 'en' | 'es'; category: WordKind }) {
  return apiFetch<{ challengeId: string; words: string[] }>('/auth/organizer/email/sent/start', { body: params });
}

export function confirmOrganizerSent(params: { challengeId: string; headers: string; body?: string; organizerCredential?: OrganizerKeysBody }) {
  return withRefreshLock(() => apiFetch<CreatedInitiativeResult>('/auth/organizer/email/sent/confirm', { body: params }));
}

// The single sign-on start address. To verify a membership it carries the phone's blinded request, which
// names no member.
export function buildSsoStartUrl(params: {
  provider: SsoProvider;
  initiativeId?: string;
  draftToken?: string;
  returnRef?: string;
  membership?: { epoch: number; blindedMessage: string };
  joinTicket?: string;
}) {
  const url = new URL('/auth/sso/start', API_BASE_URL);
  url.searchParams.set('provider', params.provider);
  if (params.initiativeId) url.searchParams.set('initiativeId', params.initiativeId);
  if (params.draftToken) url.searchParams.set('draftToken', params.draftToken);
  if (params.returnRef) url.searchParams.set('returnRef', params.returnRef);
  if (params.joinTicket) url.searchParams.set('joinTicket', params.joinTicket);
  if (params.membership) {
    url.searchParams.set('intent', 'membership');
    url.searchParams.set('epoch', String(params.membership.epoch));
    url.searchParams.set('blindedMessage', params.membership.blindedMessage);
  }
  return url.toString();
}

// An event's details are sent plain, or sealed in this browser.
export type EventDetailsBody<K extends 'strike' | 'meeting'> =
  | { [F in `${K}Details`]?: string }
  | { [F in `${K}DetailsSealed`]: string };

export function scheduleStrike(
  fetcher: Fetcher,
  initiativeId: string,
  params: { strikeDate: string; strikeEnd?: string; checkinEnabled?: boolean } & EventDetailsBody<'strike'>,
) {
  return fetcher<ScheduleStrikeResult>(`/initiatives/${initiativeId}/schedule`, { body: params });
}

// A member's own commitments and pledges. Each answer carries the member's own state and the count as shown
// to them: the last five-minute mark's, with their own answer.
export async function commitToStrike(fetcher: Fetcher, initiativeId: string) {
  return withOwnCount(initiativeId, 'strike', await fetcher<StrikeCommitmentResult>(`/initiatives/${initiativeId}/strike/commit`, { method: 'POST' }));
}

export async function withdrawFromStrike(fetcher: Fetcher, initiativeId: string) {
  const reply = await fetcher<StrikeCommitmentResult>(`/initiatives/${initiativeId}/strike/withdraw`, { method: 'POST' });
  noteTakenBack(initiativeId, 'strike');
  return withOwnCount(initiativeId, 'strike', reply);
}

export async function pledgeSupport(fetcher: Fetcher, initiativeId: string) {
  return withOwnCount(initiativeId, 'pledges', await fetcher<PledgeResult>(`/initiatives/${initiativeId}/pledge/commit`, { method: 'POST' }));
}

export async function withdrawPledge(fetcher: Fetcher, initiativeId: string) {
  const reply = await fetcher<PledgeResult>(`/initiatives/${initiativeId}/pledge/withdraw`, { method: 'POST' });
  noteTakenBack(initiativeId, 'pledges');
  return withOwnCount(initiativeId, 'pledges', reply);
}

export function updateEstimatedUnitSize(fetcher: Fetcher, initiativeId: string, estimatedUnitSize: number | null) {
  return fetcher<EstimatedUnitSizeResult>(`/initiatives/${initiativeId}/estimated-unit-size`, {
    method: 'PATCH',
    body: { estimatedUnitSize },
  });
}

export function updateIndustry(fetcher: Fetcher, initiativeId: string, industry: string | null) {
  return fetcher<IndustryResult>(`/initiatives/${initiativeId}/industry`, {
    method: 'PATCH',
    body: { industry },
  });
}

export function startUnionDrive(fetcher: Fetcher, initiativeId: string) {
  return fetcher<StartUnionDriveResult>(`/initiatives/${initiativeId}/union-drive/start`, { method: 'POST' });
}

// An organizer's words for an event's record, plain or sealed in the browser, with the names mentioned and
// the tag that lets a report of it be checked.
export type LeadWordsInput = string | { contentSealed: string; mentions: string[]; frankingTag: string };
export function leadWordsBody(field: 'reason' | 'summary', words: LeadWordsInput): Record<string, unknown> {
  return typeof words === 'string'
    ? { [field]: words }
    : { [`${field}Sealed`]: words.contentSealed, mentions: words.mentions, frankingTag: words.frankingTag };
}

export function cancelStrike(fetcher: Fetcher, initiativeId: string, reason: LeadWordsInput) {
  return fetcher<EndStrikeResult>(`/initiatives/${initiativeId}/strike/cancel`, { body: leadWordsBody('reason', reason) });
}

export function completeStrike(fetcher: Fetcher, initiativeId: string, summary: LeadWordsInput) {
  return fetcher<EndStrikeResult>(`/initiatives/${initiativeId}/strike/complete`, { body: leadWordsBody('summary', summary) });
}

export function scheduleMeeting(
  fetcher: Fetcher,
  initiativeId: string,
  params: { meetingDate: string; meetingEnd?: string } & EventDetailsBody<'meeting'>,
) {
  return fetcher<ScheduleMeetingResult>(`/initiatives/${initiativeId}/meeting/schedule`, { body: params });
}

export async function commitToMeeting(fetcher: Fetcher, initiativeId: string) {
  return withOwnCount(initiativeId, 'meeting', await fetcher<MeetingCommitmentResult>(`/initiatives/${initiativeId}/meeting/commit`, { method: 'POST' }));
}

export async function withdrawFromMeeting(fetcher: Fetcher, initiativeId: string) {
  const reply = await fetcher<MeetingCommitmentResult>(`/initiatives/${initiativeId}/meeting/withdraw`, { method: 'POST' });
  noteTakenBack(initiativeId, 'meeting');
  return withOwnCount(initiativeId, 'meeting', reply);
}

export interface JoinQrResult {
  joinUrl: string;
  inviteEnding?: string | null;
  qrCodePngBase64: string;
}

export function getJoinQr(fetcher: Fetcher, initiativeId: string) {
  return fetcher<JoinQrResult>(`/initiatives/${initiativeId}/join-qr`);
}

export function cancelMeeting(fetcher: Fetcher, initiativeId: string, reason: LeadWordsInput) {
  return fetcher<EndMeetingResult>(`/initiatives/${initiativeId}/meeting/cancel`, { body: leadWordsBody('reason', reason) });
}

export function completeMeeting(fetcher: Fetcher, initiativeId: string, summary: LeadWordsInput) {
  return fetcher<EndMeetingResult>(`/initiatives/${initiativeId}/meeting/complete`, { body: leadWordsBody('summary', summary) });
}

// Asks the server to close the group, which deletes it.
export function closeInitiative(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CloseInitiativeResult>(`/initiatives/${initiativeId}/close`, { body: {} });
}

export function updateInitiativeDescription(fetcher: Fetcher, initiativeId: string, body: string | { description: string } | { descriptionSealed: string }) {
  return fetcher<{ description: string | null; descriptionSealed?: true }>(`/initiatives/${initiativeId}`, {
    method: 'PATCH',
    body: typeof body === 'string' ? { description: body } : body,
  });
}

export function updateOrganizerAvatar(fetcher: Fetcher, initiativeId: string, avatar: string) {
  return fetcher<{ avatar: string }>(`/initiatives/${initiativeId}/avatar`, {
    method: 'PATCH',
    body: { avatar },
  });
}

export function updateOrganizerEmblem(fetcher: Fetcher, initiativeId: string, emblem: string | null) {
  return fetcher<{ organizerEmblem: string | null }>(`/initiatives/${initiativeId}/organizer-emblem`, {
    method: 'PATCH',
    body: { emblem },
  });
}

// The join blocklist. Adding sends the address itself with the organizer's label, plain or sealed. Only
// labels and dates come back, never an address.
export function getEmailBlocklist(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ entries: BlockedEmailEntry[] }>(`/initiatives/${initiativeId}/email-blocklist`);
}

export function addBlockedEmail(fetcher: Fetcher, initiativeId: string, email: string, label?: { label: string } | { labelSealed: string }) {
  return fetcher<{ added: boolean }>(`/initiatives/${initiativeId}/email-blocklist`, {
    method: 'POST',
    body: { email, ...(label ?? {}) },
  });
}

export function removeBlockedEmail(fetcher: Fetcher, initiativeId: string, entryId: string) {
  return fetcher<{ removed: boolean }>(`/initiatives/${initiativeId}/email-blocklist/${entryId}`, { method: 'DELETE' });
}

// The organizer's public name is sent as its hash with a copy sealed to their own key. An empty name
// clears it.
export async function updateOrganizerUsername(fetcher: Fetcher, initiativeId: string, username: string, usernameSelf?: string) {
  const body = username.trim() !== ''
    ? await sealedNameBody(initiativeId, username.trim(), usernameSelf)
    : { username };
  return fetcher<{ organizerUsername: string | null }>(`/initiatives/${initiativeId}/organizer-username`, {
    method: 'PATCH',
    body,
  });
}

// The organizer's notification settings come back as on or off per channel, never the address.
export function getOrganizerNotifyPreference(fetcher: Fetcher, initiativeId: string) {
  return fetcher<NotifyChannels>(`/initiatives/${initiativeId}/organizer-notify-preference`);
}

// Taking over from an organizer who lost access: two co-organizers act, a waiting period runs in front of
// every lead, and any lead can cancel it.
export interface ReissueState {
  coOrganizerCount: number;
  windowDays: number;
  reclaimable: boolean;
  request: {
    status: 'requested' | 'approved';
    requestedBy: string | null;
    approvedBy: string | null;
    requestedByName?: SealedName | null;
    approvedByName?: SealedName | null;
    eligibleAt: string | null;
    frozen: boolean;
    createdAt: string;
    mine: boolean;
    canApprove: boolean;
  } | null;
}

export function getOrganizerReissue(fetcher: Fetcher, initiativeId: string) {
  return fetcher<ReissueState>(`/initiatives/${initiativeId}/organizer-reissue`);
}

export function requestOrganizerReissue(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ status: string }>(`/initiatives/${initiativeId}/organizer-reissue`, { body: {} });
}

export function approveOrganizerReissue(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ status: string; eligibleAt: string | null }>(
    `/initiatives/${initiativeId}/organizer-reissue/approve`,
    { body: {} },
  );
}

export function cancelOrganizerReissue(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ cancelled: true }>(`/initiatives/${initiativeId}/organizer-reissue/cancel`, { body: {} });
}

// A claim carries the credential made in the claimant's browser, and then the answer carries no key or
// code.
export function claimOrganizerReissue(fetcher: Fetcher, initiativeId: string, organizerCredential?: OrganizerKeysBody) {
  return fetcher<{ organizerKey: string | null; recoveryCode: string | null }>(
    `/initiatives/${initiativeId}/organizer-reissue/claim`,
    { body: organizerCredential ? { organizerCredential } : {} },
  );
}

export function reclaimOrganizerReissue(fetcher: Fetcher, initiativeId: string, organizerCredential?: OrganizerKeysBody) {
  return fetcher<{ organizerKey: string | null; recoveryCode: string | null }>(
    `/initiatives/${initiativeId}/organizer-reissue/reclaim`,
    { body: organizerCredential ? { organizerCredential } : {} },
  );
}

// The direct handover: the organizer offers the seat to a named co-organizer, who takes it by accepting.
// Every lead can see the offer.
export interface HandoverOffer {
  from: string | null;
  to: string | null;
  fromName?: SealedName | null;
  toName?: SealedName | null;
  stayCoOrganizer: boolean;
  expiresAt: string;
  createdAt: string;
  mine: boolean;
}

export interface HandoverState {
  offerDays: number;
  offer: HandoverOffer | null;
  candidates?: Array<{ handle: string; username: string | null; name?: SealedName | null }>;
  hasDisplayName?: boolean;
  outgoingSalt?: string;
}

export function getOrganizerHandover(fetcher: Fetcher, initiativeId: string) {
  return fetcher<HandoverState>(`/initiatives/${initiativeId}/organizer-handover`);
}

// The offer carries the outgoing organizer's new member password as its sign-in value, with their key
// locked under it, never the password.
export function offerOrganizerHandover(
  fetcher: Fetcher,
  initiativeId: string,
  params: {
    toHandle: string;
    stayCoOrganizer: boolean;
    outgoing: { signIn: string; salt: string; privateKeyByPassword: string; secondByPassword?: string; keySignIn: string };
  },
) {
  return fetcher<{ expiresAt: string }>(`/initiatives/${initiativeId}/organizer-handover`, { body: params });
}

export function withdrawOrganizerHandover(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ withdrawn: true }>(`/initiatives/${initiativeId}/organizer-handover/withdraw`, { body: {} });
}

export function declineOrganizerHandover(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ declined: true }>(`/initiatives/${initiativeId}/organizer-handover/decline`, { body: {} });
}

export function acceptOrganizerHandover(fetcher: Fetcher, initiativeId: string, organizerCredential?: OrganizerKeysBody) {
  return fetcher<{ organizerKey: string | null; recoveryCode: string | null }>(
    `/initiatives/${initiativeId}/organizer-handover/accept`,
    { body: organizerCredential ? { organizerCredential } : {} },
  );
}

// A former organizer's requests to rejoin, which every lead can see and stop while the wait runs.
export interface OrganizerReturnRequest {
  id: string;
  name: string | null;
  sealedName?: SealedName | null;
  method: 'work' | 'contact' | 'key';
  eligibleAt: string;
  createdAt: string;
}

export function getOrganizerReturns(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: OrganizerReturnRequest[] }>(`/initiatives/${initiativeId}/organizer-returns`);
}

export function stopOrganizerReturn(fetcher: Fetcher, initiativeId: string, returnId: string) {
  return fetcher<{ stopped: true }>(`/initiatives/${initiativeId}/organizer-returns/${returnId}/stop`, { body: {} });
}

export function getOrganizerRecoveryCodeState(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ hasRecoveryCode: boolean; acknowledged: boolean }>(
    `/initiatives/${initiativeId}/organizer-recovery-code`,
  );
}

export function acknowledgeOrganizerRecoveryCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ acknowledged: boolean }>(
    `/initiatives/${initiativeId}/organizer-recovery-code/acknowledge`,
    { body: {} },
  );
}

// The organizer's own private key, locked by the organizer key, for their browser to open.
export function getOrganizerKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ publicKey: string; privateKeyByKey: string; second?: NamedSecondHalf }>(`/initiatives/${initiativeId}/organizer/keys`);
}

export function regenerateOrganizerRecoveryCodeWithKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: { signIn: string; recovery: RecoveryKeysBody },
) {
  return fetcher<{ ok: true }>(`/initiatives/${initiativeId}/organizer-recovery-code`, { body });
}

// Changing a contact address needs the organizer key's sign-in value.
export function updateOrganizerNotifyPreference(
  fetcher: Fetcher,
  initiativeId: string,
  params: {
    notifyEmail?: string | null;
    notifyPhone?: string | null;
    notifyLang?: string | null;
    signIn?: string;
  },
) {
  return fetcher<NotifyChannels>(`/initiatives/${initiativeId}/organizer-notify-preference`, {
    method: 'PATCH',
    body: params,
  });
}

// Finished polls, strikes, meetings and structure tests, each with how many took part, never who.
export function getParticipation(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ entries: ParticipationEntry[]; earlier?: string | null; lastTest?: ParticipationEntry | null; conversationsThisWeek: number }>(
    `/initiatives/${initiativeId}/participation`,
  );
}

export function getParticipationEarlier(fetcher: Fetcher, initiativeId: string, before: string) {
  return fetcher<{ entries: ParticipationEntry[]; earlier: string | null }>(
    `/initiatives/${initiativeId}/participation?before=${encodeURIComponent(before)}`,
  );
}

// For the organizers: the muted members, by handle, and the check-in count.
export function getLeadContext(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{
    mutedHandles: string[];
    checkedInCount: number;
    checkinSplit?: SplitCount;
    countsAsOf?: string | null;
    nextMarkInMs?: number | null;
    addedForYou?: string[];
  }>(`/initiatives/${initiativeId}/lead-context`);
}

// The Data tab's key view: every stored field one key protects, in pages.
export function getDataKeyView(fetcher: Fetcher, initiativeId: string, keyNum: DataKeyNum, cursor?: string | null) {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return fetcher<DataKeyViewPage>(`/initiatives/${initiativeId}/data/key/${keyNum}${qs}`);
}
