// While a member or organizer has not accepted the terms in force, the server refuses their writes except
// a listed few: accepting, leaving, stepping down or closing, their own account and settings, stopping
// what already runs, reporting abuse, writing to support, and reads sent as POST.
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import type { MemberAuth } from '../auth/memberSeat.js';
import { acceptedMemberPolicyVersion } from '../participants/repository.js';
import { acceptedOrganizerPolicyVersion } from '../auth/organizerCredentials.js';

// Reads that arrive as POST: the two searches and the read markers. They stay open while terms are owed,
// and they never count as the organizers' activity.
const READS_AS_POST: Readonly<Record<string, string>> = {
  'POST /initiatives/:id/search': 'a READ. The term is a body rather than a query string so it stays out of history, proxy logs and Referer, and nothing about a search is stored',
  'POST /initiatives/:id/data/search': 'a READ of the reader\'s own data, POSTed for the same reason',
  'POST /initiatives/:id/read-markers': 'how far the reader has read, which is theirs, and reading is not participation',
  'POST /support/report-threads/:handle/read': 'how far the reader has read one follow-up conversation, which is theirs, and reading is not participation',
};

export function isReadArrivingAsPost(method: string, routePattern: string | undefined): boolean {
  if (routePattern === undefined) return false;
  return READS_AS_POST[`${method.toUpperCase()} ${routePattern}`] !== undefined;
}

export function readsArrivingAsPostRoutes(): string[] {
  return Object.keys(READS_AS_POST);
}

// The writes that stay open while terms are owed, each with its reason.
const OPEN_WHILE_OWED: Readonly<Record<string, string>> = {
  'POST /participants/me/accept-policy': 'the way out of the obligation',
  'DELETE /participants/me': 'leaving, which is the alternative the prompt itself offers',
  'POST /initiatives/:id/close': 'the organizer cannot leave, so closing is their only exit',
  'POST /initiatives/:id/organizer-handover': 'stepping down as organizer, the exit that erases nobody',
  'POST /initiatives/:id/organizer-handover/withdraw': 'taking back an offer to step down',
  'POST /initiatives/:id/organizer-handover/decline': 'declining to take the seat participates LESS',

  'PATCH /participants/me/username': 'own identity, Settings',
  'PATCH /participants/me/avatar': 'own identity, Settings',
  'PATCH /participants/me/emblem': 'own identity, Settings',
  'PATCH /participants/me/notify-preference': 'own notification contact, Settings',
  'PATCH /initiatives/:id/avatar': "the main organizer's OWN avatar, not the initiative's, Settings",
  'PATCH /initiatives/:id/organizer-username': 'own identity, Settings',
  'PATCH /initiatives/:id/organizer-notify-preference': 'own notification contact, Settings',
  'POST /push/subscriptions': 'this device, Settings',
  'POST /push/test': 'this device proving its own subscription works, Settings',
  'POST /initiatives/:id/recovery-code': 'own credential recovery',
  'POST /initiatives/:id/recovery-code/acknowledge': 'own credential recovery',
  'POST /initiatives/:id/organizer-recovery-code': 'own credential recovery',
  'POST /initiatives/:id/organizer-recovery-code/acknowledge': 'own credential recovery',
  'POST /initiatives/:id/organizer-reissue': 'credential recovery under dual control',
  'POST /initiatives/:id/organizer-reissue/approve': 'a lead approving a stranded organizer, dual control',
  'POST /initiatives/:id/organizer-reissue/cancel': 'a lead vetoing a reissue, dual control',
  'POST /initiatives/:id/organizer-reissue/claim': 'credential recovery under dual control',
  'POST /initiatives/:id/organizer-reissue/reclaim': 'credential recovery under dual control',
  'POST /initiatives/:id/identity-notice/dismiss': 'dismissing a notice about oneself',
  'POST /initiatives/:id/co-organizers/ack': 'dismissing a notice about oneself',
  'POST /participants/me/co-organizer/ack-revoked': 'dismissing a notice about oneself',
  'PUT /initiatives/:id/display-settings': 'own display settings, Settings: including the language to read the new terms in',

  'POST /initiatives/:id/strike/withdraw': 'withdrawing your own commitment participates LESS',
  'POST /strike/shifts/:shiftId/withdraw': 'taking back your own strike-shift sign-up participates LESS',
  'POST /strike/shifts/:shiftId/remove': 'removing a strike shift, which only a lead can do, starts nothing',
  'POST /initiatives/:id/pledge/withdraw': 'withdrawing your own pledge participates LESS',
  'POST /initiatives/:id/meeting/withdraw': 'withdrawing your own RSVP participates LESS',
  'POST /initiatives/:id/strike/cancel': 'calling off a scheduled strike, which only a lead can do',
  'POST /initiatives/:id/strike/complete': 'closing out a strike that has happened',
  'POST /initiatives/:id/meeting/cancel': 'calling off a scheduled meeting, which only a lead can do',
  'POST /initiatives/:id/meeting/complete': 'closing out a meeting that has happened',
  'POST /initiatives/:id/checkin/stop': 'ending a check-in that is already running',
  'POST /initiatives/:id/test/withdraw': 'withdrawing your own answer to a majority test participates LESS',
  'POST /initiatives/:id/test/cancel': 'calling off a running majority test, which only a lead can do',
  'POST /initiatives/:id/test/complete': 'closing out a majority test, which deletes every answer',
  'POST /initiatives/:id/verified/:kind/cancel': 'calling off a verified-only meeting, strike or structure test, which only a lead can do',
  'POST /initiatives/:id/verified/:kind/complete': 'closing out a verified-only meeting, strike or structure test, which deletes every answer',
  'POST /initiatives/:id/verified/strike/checkin/stop': 'pausing the check-in of a verified-only strike that is already running',
  'DELETE /team-messages/:messageId': 'deleting a message you wrote participates LESS',
  'DELETE /initiatives/:id/trust/:handle': 'withdrawing your own nomination participates LESS',
  'POST /initiatives/:id/organizer-returns/:returnId/stop': "a lead stopping a former organizer's pending return",
  'POST /push/subscriptions/delete': 'unsubscribing this device participates LESS',
  'POST /initiatives/:id/email-blocklist': 'blocking an address from joining, Manage',
  'DELETE /initiatives/:id/email-blocklist/:entryId': 'undoing a block, Manage',

  'POST /posts/:postId/report': 'a report of abusive content is gated on nothing',

  'POST /support/messages': 'somebody with concerns about the new terms must be able to ask before deciding',
  'POST /support/messages/:id/edit': 'their own question, and correcting it is not participation',
  'POST /support/messages/:id/delete': 'their own question, and withdrawing it participates LESS',
  'POST /support/professional/messages/:id/delete': 'deleting a message you wrote participates LESS',

  ...READS_AS_POST,
};

// Routes that both start and stop something are open only when every field in the body asks to stop.
const OPEN_WHILE_OWED_TO_STOP: Readonly<Record<string, { reason: string; stopValues: Readonly<Record<string, unknown>> }>> = {
  'PATCH /initiatives/:id/joining': {
    reason: 'narrowing who can join or post, Manage: code alone turned off, code-only joins paused, posting limited to confirmed members',
    stopValues: { codeIsEnough: false, codeJoinPaused: true, postingConfirmedOnly: true },
  },
  'PUT /initiatives/:id/ladder': {
    reason: 'going back to Private, which shows less about yourself',
    stopValues: { level: 0, confirmed: false },
  },
  'POST /initiatives/:id/test/took-part': {
    reason: 'taking back your own "I did it"',
    stopValues: { tookPart: false },
  },
  'PUT /initiatives/:id/areas/mine': {
    reason: 'choosing no area, which is counted nowhere',
    stopValues: { areaId: null },
  },
  'POST /team-messages/:messageId/rsvp': {
    reason: 'saying you cannot come to a meeting the organizing team invited you to',
    stopValues: { answer: 'no' },
  },
  'POST /team-messages/:messageId/held': {
    reason: 'taking back a meeting marked held, which counts one fewer conversation',
    stopValues: { held: false },
  },
  'POST /initiatives/:id/members/:handle/verified': {
    reason: 'removing the mark that a member\'s identity was verified in person',
    stopValues: { verified: false },
  },
  'POST /posts/:postId/room-meeting/answer': {
    reason: 'saying you cannot come to a meeting of the organizing team',
    stopValues: { answer: 'no' },
  },
  'POST /initiatives/:id/verified/:kind/answer': {
    reason: 'taking back your own answer to a verified-only meeting, strike or structure test',
    stopValues: { committed: false, tookPart: false },
  },
};

function asksOnlyToStop(stopValues: Readonly<Record<string, unknown>>, body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false;
  const fields = Object.entries(body);
  if (fields.length === 0) return false;
  return fields.every(([field, value]) => Object.hasOwn(stopValues, field) && stopValues[field] === value);
}

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

const GATED_ROLES: ReadonlySet<string> = new Set(['participant', 'organizer']);

export function policyGateApplies(method: string, routePattern: string | undefined, role: string | undefined, body?: unknown): boolean {
  if (role === undefined || !GATED_ROLES.has(role)) return false;
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (routePattern === undefined) return true;
  const key = `${method.toUpperCase()} ${routePattern}`;
  if (OPEN_WHILE_OWED[key] !== undefined) return false;
  const toStop = OPEN_WHILE_OWED_TO_STOP[key];
  return toStop === undefined || !asksOnlyToStop(toStop.stopValues, body);
}

export function openWhileOwedToStopRoutes(): string[] {
  return Object.keys(OPEN_WHILE_OWED_TO_STOP);
}

export function openWhileOwedToStop(method: string, routePattern: string): { reason: string; stopValues: Readonly<Record<string, unknown>> } | undefined {
  return OPEN_WHILE_OWED_TO_STOP[`${method.toUpperCase()} ${routePattern}`];
}

export function openWhileOwedReason(method: string, routePattern: string): string | undefined {
  return OPEN_WHILE_OWED[`${method.toUpperCase()} ${routePattern}`];
}

export function openWhileOwedRoutes(): string[] {
  return Object.keys(OPEN_WHILE_OWED);
}

interface GateDeps {
  db: Pool | PoolClient;
  keyManager: { unwrapDek(dekRef: string, ciphertext: Buffer): Promise<string> };
  config: Pick<Config, 'policyVersion'>;
}

// Compares the version a caller accepted, read from their encrypted signup record or organizer
// credential, with the version in force. A missing record counts as not accepted.
export async function policyAcceptanceOwed(deps: GateDeps, auth: MemberAuth): Promise<boolean> {
  const { subjectId, role } = auth;
  if (subjectId === undefined) return true;
  const accepted = role === 'organizer'
    ? await acceptedOrganizerPolicyVersion(deps.db, subjectId, deps.keyManager)
    : await acceptedMemberPolicyVersion(deps.db, subjectId, deps.keyManager);
  return accepted !== deps.config.policyVersion;
}
