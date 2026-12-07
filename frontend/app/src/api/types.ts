export type VerificationMethod = 'sso_google' | 'sso_microsoft' | 'email_code' | 'in_person';

export interface SplitCount {
  all: number;
  confirmed: number | null;
  confirmedUnder5: boolean;
}
export type SubjectRole = 'organizer' | 'participant';
export type SsoProvider = 'google' | 'microsoft';

export interface InitiativeSummary {
  id: string;
  title: string;
  domain: string;
  description: string | null;
  descriptionSealed?: true;
  verificationMethod: VerificationMethod;
  status: string;
  estimatedUnitSize: number | null;
  pledgeCount: number;
  industry: string | null;
  hasExistingUnion: boolean;
  unionDriveStartedAt: string | null;
  strikeDate: string | null;
  strikeEnd: string | null;
  strikeDetails: string | null;
  strikeDetailsSealed?: boolean;
  checkinEnabled: boolean;
  checkinActive: boolean;
  checkinStartedAt: string | null;
  participantCount: number;
  strikeCommitmentCount: number;
  meetingDate: string | null;
  meetingEnd: string | null;
  meetingDetails: string | null;
  meetingDetailsSealed?: boolean;
  meetingCommitmentCount: number;
  organizerAvatar: string;
  organizerEmblem: string | null;
  organizerUsername: string | null;
  organizerName?: SealedName | null;
  autoDeleteAt: string | null;
  autoDeleteDays: number;
  frozen: boolean;
  pauseReference?: string | null;
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  postingConfirmedOnly?: boolean;
  split?: { members: SplitCount; pledges: SplitCount; strike: SplitCount; meeting: SplitCount; test?: SplitCount; testTookPart?: SplitCount } | null;
  majorityTest?: MajorityTestSummary | null;
  testCommittedCount?: number;
  testTookPartCount?: number;
  codeJoinBurst?: boolean;
  createdAt: string;
}

export type InitiativePreview = Pick<InitiativeSummary, 'id' | 'title' | 'domain' | 'verificationMethod'> & {
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
};

export interface CreatedInitiativeResult {
  initiativeId: string;
  organizerKey: string | null;
  recoveryCode: string | null;
  accessToken: string;
  unlockSecret?: string;
}

export interface AccessTokenResult {
  accessToken: string;
  unlockSecret?: string;
  keys?: { publicKey: string; privateKeyByPassword: string };
  organizerKeys?: { publicKey: string; privateKeyByKey: string };
}

export interface MemberKeysBody {
  signIn: string;
  salt: string;
  publicKey: string;
  privateKeyByPassword: string;
  recovery: { selector: string; signIn: string; privateKeyByRecovery: string };
}

export interface OrganizerKeysBody {
  signIn: string;
  publicKey: string;
  privateKeyByKey: string;
  recovery: { selector: string; signIn: string; privateKeyByRecovery: string };
}

export interface EmailStartResult {
  challengeId: string;
}

export type EmailConfirmResult =
  | { outcome: 'existing' }
  | { outcome: 'organizer' }
  | { outcome: 'new'; signupToken: string };

export type SsoParticipantOutcome =
  | { outcome: 'existing'; initiativeId: string }
  | { outcome: 'organizer'; initiativeId: string }
  | { outcome: 'new'; signupToken: string; initiativeId: string };

export interface SsoReturnOutcome {
  outcome: 'organizer_return';
  initiativeId: string;
  eligibleAt: string;
  username: string | null;
}

export interface SsoMembershipOutcome {
  outcome: 'membership_verified';
  initiativeId: string;
  epoch: number;
  signature: string;
}

export type SsoCallbackResult = SsoParticipantOutcome | CreatedInitiativeResult | SsoReturnOutcome | SsoMembershipOutcome;

export interface NotifyChannels {
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
}

import type { Copy } from '../i18n/copy';

export interface DataField {
  label: Copy;
  value: Copy;
  present: boolean;
  accessibleToAnyone: boolean;
  accessibleToYou: boolean;
  note?: Copy;
  deletedOnLeave?: boolean;
  encKey?: 1 | 2;
  sealed?: boolean;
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
export interface DataRecord {
  title?: Copy;
  fields: DataField[];
  deletedOnLeave?: boolean;
  action?: DataRecordAction;
}
export interface DataRecordAction {
  kind: 'withdraw_trust';
  handle: string;
}
export interface DataCategory {
  key: string;
  title: Copy;
  description: Copy;
  records: DataRecord[];
  note?: Copy;
  pagination?: { hasMore: boolean; cursor: string | null };
}
export interface DataCategoryPage {
  records: DataRecord[];
  pagination: { hasMore: boolean; cursor: string | null };
}
export interface DataInventory {
  legend: Copy;
  columns: { present: Copy; accessibleToAnyone: Copy; accessibleToYou: Copy };
  categories: DataCategory[];
}

export type SupportSenderRole = 'member' | 'admin';
export interface SupportMessage {
  id: string;
  senderRole: SupportSenderRole;
  body: string;
  createdAt: string;
  adminDisplayName: string | null;
  adminAvatar: string | null;
  adminEmblemColor?: string | null;
  editedAt: string | null;
  mine?: boolean;
}

export type BroadcastLevel = 'info' | 'warning';

export interface Broadcast {
  id: string;
  body: string;
  level: BroadcastLevel;
  active: boolean;
  expiresAt: string | null;
  createdAt: string;
  authorDisplayName: string | null;
  authorAvatar: string | null;
  authorEmblemColor?: string | null;
}

export interface SignupParams {
  signupToken: string;
  usernameHash: string;
  credential: MemberKeysBody;
  usernameSelf: string;
  notifyEmail?: string | null;
  notifyPhone?: string | null;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
}

export type CoOrganizerState = 'none' | 'pending' | 'accepted' | 'declined';

export interface MuteState {
  byGroup: boolean;
  byTeam: boolean;
  teamCaseRef?: string | null;
}

export interface MajorityTestSummary {
  action: string;
  actionSealed?: true;
  date: string;
  targetPct: number;
  workforceSize: number;
}

export interface ParticipantSelf {
  handle: string;
  username: string | null;
  name?: SealedName | null;
  nameSelf?: string | null;
  nameHash?: string | null;
  identityNoticeDismissedAt: string | null;
  policy: { current: string; accepted: string | null; mustAccept: boolean };
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
  hasRecoveryCode: boolean;
  recoveryCodeAcknowledged: boolean;
  strikeCommitted: boolean;
  strikeChangedAt: string | null;
  meetingCommitted: boolean;
  testCommitted?: boolean;
  testTookPart?: boolean;
  pledged: boolean;
  canPost: boolean;
  mute?: MuteState;
  avatar: string;
  coOrganizerState: CoOrganizerState;
  isOrganizer?: boolean;
  emblem: string | null;
  coOrganizerRevokedUnseen: boolean;
  confirmed?: boolean;
}

export interface UpdateNotifyPreferenceParams {
  signIn?: string;
  notifyEmail?: string | null;
  notifyEmailDigests?: boolean;
  notifyPhone?: string | null;
  notifyLang?: string | null;
}

export type UpdateNotifyPreferenceResult = NotifyChannels;

export interface SignupResult {
  participantId: string;
  handle: string;
  username: string | null;
  recoveryCode: string | null;
  accessToken?: string | null;
  unlockSecret?: string;
}

export type JoinedAtBucket = 'today' | 'this_week' | 'this_month' | 'earlier';

export interface OrganizerParticipantView {
  handle: string;
  username: string | null;
  name?: SealedName | null;
  isOrganizer: boolean;
  emblem: string | null;
  joinedAtBucket: JoinedAtBucket;
  canPost: boolean;
  avatar: string;
  coOrganizerState: CoOrganizerState;
}

export interface CoOrganizerOutcome {
  handle: string;
  username: string | null;
  name?: SealedName | null;
  accepted: boolean;
}

export interface ParticipantSummary {
  totalParticipants: number;
  checkedInCount: number;
  notifyOptIn: { none: number; email: number; phone: number };
  newLast24h: number;
  newLast7d: number;
  unusualJoinActivity: boolean;
  split?: { members: SplitCount; checkins: SplitCount } | null;
}

export interface ParticipantsListResult {
  participants: OrganizerParticipantView[];
  summary: ParticipantSummary;
  pagination: { hasMore: boolean; cursor: string | null };
}

export interface ParticipantsPage {
  participants: OrganizerParticipantView[];
  pagination: { hasMore: boolean; cursor: string | null };
}

export interface MemberTile {
  avatar: string;
  username: string | null;
  name?: SealedName | null;
  handle: string | null;
  isOrganizer: boolean;
  isCoOrganizer: boolean;
  emblem: string | null;
  mine?: true;
}
export interface MembersWallResult {
  members: MemberTile[];
  total: number;
  split?: SplitCount | null;
  pagination: { hasMore: boolean; cursor: string | null };
}
export interface MembersWallPage {
  members: MemberTile[];
  pagination: { hasMore: boolean; cursor: string | null };
}

export type PostType = 'update' | 'poll';
export type PostLabel = 'win' | 'whyIn';
export type PostAuthorType = 'organizer' | 'participant';
export type StrikeEvent = 'cancelled' | 'completed';
export type MeetingEvent = 'cancelled' | 'completed';
export type TestEvent = 'cancelled' | 'completed';
export interface RoomMeetingView {
  at: string;
  mode: 'in_person' | 'virtual';
  where: string;
  whereSealed?: true;
  whereHistory?: true;
  answers: { handle: string; name: string; sealedName?: SealedName | null; answer: 'yes' | 'no' }[];
  mine: 'yes' | 'no' | null;
}

export type PollAnswers = 'one' | 'several' | 'score';

export interface PollTallyEntry {
  optionValue: string;
  optionIndex?: number;
  count: number;
  split?: SplitCount;
  scores?: number[];
}

export interface Post {
  id: string;
  audience: 'all' | 'leads' | 'verified';
  initiativeId: string;
  type: PostType;
  content: string | null;
  question: string | null;
  options: string[] | null;
  editedAt?: string | null;
  editedByName?: string | null;
  closesAt: string | null;
  createdAt: string;
  authorType: PostAuthorType;
  authorUsername: string | null;
  authorHandle: string | null;
  authorIsCoOrganizer: boolean;
  fromEarlierOrganizer?: boolean;
  authorAvatar: string;
  tally?: PollTallyEntry[];
  responded?: number;
  pollAnswers?: PollAnswers | null;
  maxChoices?: number | null;
  myResponse?: string | null;
  myResponseIndex?: number | null;
  myChoices?: string[] | null;
  myChoiceIndexes?: number[] | null;
  myScores?: number[] | null;
  agreeCount: number;
  iAgreed?: boolean;
  iReported?: boolean;
  organizerAgreed: boolean;
  hasImage: boolean;
  hasFile: boolean;
  fileName: string | null;
  authorEmblem: string | null;
  strikeEvent: StrikeEvent | null;
  meetingEvent: MeetingEvent | null;
  testEvent?: TestEvent | null;
  roomMeeting?: RoomMeetingView | null;
  notify: boolean;
  automated: boolean;
  replyTo?: ReplyRef | null;
  replyCount?: number;
  mentions?: string[];
  mentionHandles?: string[];
  mentionNames?: SealedName[];
  authorName?: SealedName | null;
  editedBy?: SealedName | null;
  documentRef?: { id: string; title: string; titleSealed?: true } | null;
  threshold?: number | null;
  managementResponse?: boolean;
  postLabel?: PostLabel | null;
  labelSealed?: string;
  finalTotals?: FinalTotals | null;
  textSealed?: true;
  frankingTag?: string;
  authorKey?: string;
  historySealed?: true;
  optionTags?: string[];
}

export interface FinalTotals {
  committed: number;
  checkedIn: number | null;
  tookPart: number | null;
  shifts?: { startsAt: string; endsAt: string; signedUp: number; note?: string | null }[];
}

export interface ParticipationEntry {
  kind: 'poll' | 'strike' | 'meeting' | 'test';
  outcome: 'closed' | 'completed' | 'cancelled';
  endedAt: string;
  count: number;
  secondCount: number | null;
  verifiedOnly?: boolean;
}

export interface DocumentSummary {
  id: string;
  title: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  openSuggestionCount?: number;
  verifiedOnly?: boolean;
  textSealed?: true;
}

export interface Document extends DocumentSummary {
  initiativeId: string;
  body: string;
}

export type SuggestionStatus = 'open' | 'accepted' | 'dismissed';

export interface DocumentSuggestion {
  id: string;
  documentId: string;
  suggesterUsername: string | null;
  suggesterName?: SealedName | null;
  suggesterHandle: string | null;
  proposedBody: string;
  baseBody: string | null;
  note: string | null;
  baseVersion: number;
  status: SuggestionStatus;
  createdAt: string;
  resolvedAt: string | null;
  textSealed?: true;
  authorKey?: string;
  frankingTags?: { proposal: string; base?: string; note?: string };
}

export interface SealedName {
  handle: string;
  sealed: string;
  hash: string;
}

export interface ReplyRef {
  id: string;
  authorType: PostAuthorType;
  authorUsername: string | null;
  authorName?: SealedName | null;
  authorHandle: string | null;
  fromEarlierOrganizer?: boolean;
  createdAt: string;
}

export interface CreatePostParams {
  type: PostType;
  content?: string;
  contentSealed?: string;
  mentions?: string[];
  question?: string;
  questionSealed?: string;
  optionsSealed?: string[];
  frankingTag?: string;
  authorKey?: string;
  options?: string[];
  closesAt?: string;
  notify?: boolean;
  threshold?: number;
  answers?: PollAnswers;
  maxChoices?: number;
  managementResponse?: boolean;
  postLabel?: PostLabel;
  labelSealed?: string;
  replyToId?: string;
  image?: { dataBase64: string };
  file?: { dataBase64: string; fileName: string };
}

export type SubmitPollResponseResult = Record<string, never>;

export interface AgreeResult {
  count?: number;
  iAgreed?: boolean;
  organizerAgreed?: boolean;
}

export interface CheckinStartResult {
  code: string;
  qrCodePngBase64: string;
}

export interface CheckinCodeResult {
  code: string | null;
  qrCodePngBase64: string | null;
}

export interface CheckinConfirmResult {
  checkedInAt: string | null;
}

export interface ScheduleStrikeResult {
  initiativeId: string;
  status: string;
  strikeDate: string;
  strikeEnd: string | null;
  checkinEnabled: boolean;
  strikeDetails: string | null;
  strikeDetailsSealed?: boolean;
}

export interface StrikeCommitmentResult {
  committed: boolean;
  count: number;
}

export interface ScheduleMeetingResult {
  initiativeId: string;
  meetingDate: string;
  meetingEnd: string | null;
  meetingDetails: string | null;
  meetingDetailsSealed?: boolean;
}

export interface MeetingCommitmentResult {
  committed: boolean;
  count: number;
}

export interface PledgeResult {
  pledged: boolean;
  count: number;
}

export interface EstimatedUnitSizeResult {
  estimatedUnitSize: number | null;
}

export interface IndustryResult {
  industry: string | null;
}

export interface StartUnionDriveResult {
  unionDriveStartedAt: string | null;
}

export interface CloseInitiativeResult {
  status: 'closing';
}

export type RealtimeEvent =
  | { type: 'post_created'; post: Post }
  | { type: 'post_updated'; post: Post }
  | { type: 'post_deleted'; postId: string }
  | { type: 'poll_tally_updated'; postId: string; tally: PollTallyEntry[]; responded?: number }
  | { type: 'post_agreement_updated'; postId: string; count: number }
  | { type: 'post_organizer_agreement_updated'; postId: string; organizerAgreed: boolean }
  | { type: 'checkin_count_updated'; checkedInCount: number }
  | { type: 'strike_commitment_updated'; count: number }
  | { type: 'meeting_commitment_updated'; count: number }
  | { type: 'pledge_commitment_updated'; count: number };

export interface BlockedEmailEntry {
  id: string;
  label: string | null;
  labelSealed?: boolean;
  createdAt: string;
}

export type DataKeyNum = 1 | 2 | 'e2ee';

export interface DataKeyViewRow {
  categoryKey: string;
  categoryTitle: Copy;
  field: DataField;
}

export interface DataKeyViewPage {
  rows: DataKeyViewRow[];
  hasMore: boolean;
  cursor: string | null;
  total: number;
}
