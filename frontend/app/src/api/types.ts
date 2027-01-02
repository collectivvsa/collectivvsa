// The shapes of the requests and answers the app exchanges with the server.

export type VerificationMethod = 'sso_google' | 'sso_microsoft' | 'email_code' | 'in_person';

export interface SplitCount {
  all: number;
  confirmed: number | null;
  confirmedUnder5: boolean;
}
export type SubjectRole = 'organizer' | 'participant';
export type SsoProvider = 'google' | 'microsoft';

// What a verified member sees of the group: its details, the organizer's public name and avatar, and
// counts that name nobody.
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
  professionalOrganizers?: boolean;
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  postingConfirmedOnly?: boolean;
  inviteCodeChanged?: boolean;
  split?: { members: SplitCount; pledges: SplitCount; strike: SplitCount; meeting: SplitCount; test?: SplitCount; testTookPart?: SplitCount } | null;
  countsAsOf?: string | null;
  nextMarkInMs?: number | null;
  addedForYou?: string[];
  majorityTest?: MajorityTestSummary | null;
  testCommittedCount?: number;
  testTookPartCount?: number;
  codeJoinBurst?: boolean;
  createdAt: string;
}

// What anyone else holding the invite code sees: the work domain, the sign-in method, the title, and how
// to join.
export type InitiativePreview = Pick<InitiativeSummary, 'id' | 'title' | 'domain' | 'verificationMethod'> & {
  codeIsEnough?: boolean;
  codeJoinPaused?: boolean;
  joinTicket?: string;
};

export interface CreatedInitiativeResult {
  initiativeId: string;
  organizerKey: string | null;
  recoveryCode: string | null;
  accessToken: string;
  unlockSecret?: string;
}

// A sign-in's answer: the access token, the value that opens this session's device copy of the key, and
// the private key locked by the password or the organizer key.
export interface AccessTokenResult {
  accessToken: string;
  unlockSecret?: string;
  keys?: { publicKey: string; privateKeyByPassword: string; second?: NamedSecondHalf };
  organizerKeys?: { publicKey: string; privateKeyByKey: string; second?: NamedSecondHalf };
}

// What a member's browser sends to set up its credential: a sign-in value, the salt, the public key, and
// the private key locked under the password and under a recovery code.
export interface MemberKeysBody {
  signIn: string;
  salt: string;
  publicKey: string;
  privateKeyByPassword: string;
  recovery: RecoveryKeysBody;
  second?: SecondHalfPublic;
  secondByPassword?: string;
}
export interface RecoveryKeysBody {
  selector: string;
  signIn: string;
  privateKeyByRecovery: string;
  secondByRecovery?: string;
}

export interface OrganizerKeysBody {
  signIn: string;
  publicKey: string;
  privateKeyByKey: string;
  recovery: RecoveryKeysBody;
  second?: SecondHalfPublic;
  secondByKey?: string;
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
  | { outcome: 'new'; signupToken: string; initiativeId: string; inviteEnding?: string };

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

// Notification settings come back as on or off for each channel, with the language, never the stored
// address.
export interface NotifyChannels {
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
}

import type { Copy } from '../i18n/copyTypes';
import type { NamedSecondHalf, SecondHalfPublic } from '../crypto/secondHalf';

// The Data tab: each value is a display string the server prepared, the real value only where the viewer
// may read it. A sealed value opens only in the viewer's browser.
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

// What joining sends: the signup token, the username's hash with a copy sealed to the new member's key,
// the credential made in the browser, optional contacts, the attestations, and the policy version and text
// shown.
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

// The member's own record: their handle and name, their settings, and their own commitments, never anyone
// else's. Contacts come only as on or off.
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

// Changing a contact address needs the password's sign-in value, since a reset link can be sent there.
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

// The organizers' view of each member: handle, name, avatar and status, with the join time only as a rough
// period. It carries no contact details.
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
  nextMarkInMs?: number | null;
}

export interface ParticipantsPage {
  participants: OrganizerParticipantView[];
  pagination: { hasMore: boolean; cursor: string | null };
}

// The members' wall: a tile carries a name and handle only for a member who has posted, and for the
// organizers.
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
  nextMarkInMs?: number | null;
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

// A post as the app receives it. Its author is named by public handle and name, never by internal ID.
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
  tallyAsOf?: string | null;
  myAnswerAdded?: boolean;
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

// A member's name sealed by their own app, with the hash a reader checks it against before showing it.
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
  countsAsOf?: string | null;
  addedForYou?: string[];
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
  countsAsOf?: string | null;
  addedForYou?: string[];
}

export interface PledgeResult {
  pledged: boolean;
  count: number;
  countsAsOf?: string | null;
  addedForYou?: string[];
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

// What the live connection pushes: posts, counts as plain numbers that name nobody, and signals that a
// view changed and should be asked for again, carrying at most the id of the post or document concerned
// and a post's time and channel.
export type RealtimeEvent =
  | { type: 'post_created'; post: Post }
  | { type: 'post_updated'; post: Post }
  | { type: 'post_deleted'; postId: string }
  | { type: 'post_restored'; postId: string; createdAt: string; audience: 'all' | 'leads' | 'verified' }
  | { type: 'documents_changed'; documentId: string }
  | { type: 'post_changed'; postId: string; createdAt: string; audience: 'all' | 'leads' | 'verified' }
  | { type: 'group_keys_renewed' }
  | { type: 'post_agreement_updated'; postId: string; count: number }
  | { type: 'post_organizer_agreement_updated'; postId: string; organizerAgreed: boolean }
  | { type: 'verified_changed' }
  | { type: 'self_changed' }
  | { type: 'team_changed' }
  | { type: 'checkin_code_changed' };

// A blocked join address comes back as the organizer's label and the date only, never the address.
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
