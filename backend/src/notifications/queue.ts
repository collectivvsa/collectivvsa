// The notification sender's job queue. A job holds the kind of notice, the IDs it is about and at most
// a date, never an address, a name or any message text. The sender reads what it needs when it runs.
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logConnectionErrors } from '../lib/connectionErrors.js';

export const NOTIFICATION_QUEUE_NAME = 'notification-digest';

export type InitiativeDigestKind =
  | 'update'
  | 'poll'
  | 'strike_scheduled'
  | 'strike_cancelled'
  | 'strike_completed'
  | 'meeting_scheduled'
  | 'meeting_cancelled'
  | 'meeting_completed'
  | 'union_drive_started'
  | 'document_created'
  | 'closure'
  | 'strike_reminder'
  | 'meeting_reminder'
  | 'checkin_reminder'
  | 'inactivity_warning'
  | 'code_join_burst'
  | 'key_waiting';

export type NotificationDigestJobData =
  | {
      kind: InitiativeDigestKind;
      initiativeId: string;
      reason?: 'inactivity';
    }
  | { kind: 'operator_broadcast'; broadcastId: string }
  | { kind: 'recovery_link'; selector: string }
  | { kind: 'test_push'; initiativeId: string; endpointHash: string }
  | { kind: 'organizer_return'; returnId: string }
  | {
      kind: 'organizer_seat_request';
      initiativeId: string;
      stage: SeatRequestStage;
      eligibleAt: string | null;
    }
  | { kind: 'member_notice'; initiativeId: string; notice: MemberNotice; ref: string }
  | { kind: 'operator_alert'; alert: OperatorAlert }
  | { kind: 'operator_summary_sweep' };

export type OperatorAlert = 'contact_us' | 'report' | 'professional';

export const OPERATOR_SUMMARY_SWEEP_EVERY_MS = 5 * 60 * 1000;

export type MemberNotice = 'team_message' | 'key_arrived';

export type SeatRequestStage = 'requested' | 'approved';

// No job is retried, since a retry would send again to everyone already reached. A recipient who
// misses one notice gets the next. Records of finished and failed jobs are trimmed.
export function createNotificationQueue(connection: Redis, prefix: string): Queue<NotificationDigestJobData> {
  return logConnectionErrors(new Queue<NotificationDigestJobData>(NOTIFICATION_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      removeOnComplete: 1000,
      removeOnFail: 2000,
    },
  }), 'notification queue');
}

export async function enqueueNotificationDigest(
  queue: Queue<NotificationDigestJobData>,
  data: NotificationDigestJobData,
): Promise<void> {
  await queue.add('digest', data);
}

export const KEY_WAITING_DELAY_MS = 30 * 60_000;

export const keyWaitingMarker = (initiativeId: string, day: string): string => `reminder:key-waiting:${initiativeId}:${day}`;

// A check for a newcomer still waiting for the group's key, run at a half-hour boundary at least 30
// minutes later, with at most one check per group per half hour.
export async function enqueueKeyWaitingCheck(queue: Queue<NotificationDigestJobData>, initiativeId: string, now = Date.now()): Promise<void> {
  const runSlot = Math.ceil((now + KEY_WAITING_DELAY_MS) / KEY_WAITING_DELAY_MS);
  await queue.add('digest', { kind: 'key_waiting', initiativeId }, { delay: runSlot * KEY_WAITING_DELAY_MS - now, jobId: `key-waiting-${initiativeId}-${runSlot}` });
}

// A member's own test push for one device, a reset link by its selector, a rejoin message by its
// request ID, and the organizer's seat notice by group.
export async function enqueueTestPush(
  queue: Queue<NotificationDigestJobData>,
  params: { initiativeId: string; endpointHash: string },
): Promise<void> {
  await queue.add('digest', { kind: 'test_push', ...params });
}

export async function enqueueRecoveryLink(
  queue: Queue<NotificationDigestJobData>,
  selector: string,
): Promise<void> {
  await queue.add('digest', { kind: 'recovery_link', selector });
}

export async function enqueueOrganizerReturn(
  queue: Queue<NotificationDigestJobData>,
  returnId: string,
): Promise<void> {
  await queue.add('digest', { kind: 'organizer_return', returnId });
}

export async function enqueueSeatRequestNotice(
  queue: Queue<NotificationDigestJobData>,
  params: { initiativeId: string; stage: SeatRequestStage; eligibleAt: Date | null },
): Promise<void> {
  await queue.add('digest', {
    kind: 'organizer_seat_request',
    initiativeId: params.initiativeId,
    stage: params.stage,
    eligibleAt: params.eligibleAt ? params.eligibleAt.toISOString() : null,
  });
}

// An operator alert carries only its kind: a member's conversation waiting, or a post reported.
export async function enqueueOperatorAlert(queue: Queue<NotificationDigestJobData>, alert: OperatorAlert): Promise<void> {
  await queue.add('digest', { kind: 'operator_alert', alert });
}

// The worker looks every five minutes for operators whose daily summary is due.
export async function scheduleOperatorSummarySweep(queue: Queue<NotificationDigestJobData>): Promise<void> {
  await queue.add('digest', { kind: 'operator_summary_sweep' }, { repeat: { every: OPERATOR_SUMMARY_SWEEP_EVERY_MS }, jobId: 'operator-summary-sweep' });
}

// A notice to one member is queued once per message or key request.
export async function enqueueMemberNotice(
  queue: Queue<NotificationDigestJobData>,
  params: { initiativeId: string; notice: MemberNotice; ref: string },
): Promise<void> {
  await queue.add('digest', { kind: 'member_notice', ...params }, { jobId: `member-notice-${params.notice}-${params.ref}` });
}

// A broadcast job names the broadcast only. The sender reads its text when it runs.
export async function enqueueBroadcastDigest(
  queue: Queue<NotificationDigestJobData>,
  broadcastId: string,
): Promise<void> {
  await queue.add('digest', { kind: 'operator_broadcast', broadcastId });
}

// When a group closes, its waiting and delayed jobs are removed. Broadcasts, which belong to no group,
// stay, and so do reset links and rejoin messages, whose rows are deleted with the group, so they send
// nothing.
export async function drainNotificationJobsForInitiative(
  queue: Queue<NotificationDigestJobData>,
  initiativeId: string,
): Promise<void> {
  const jobs = await queue.getJobs(['waiting', 'delayed']);
  await Promise.all(
    jobs
      .filter(
        (job) =>
          job?.data
          && job.data.kind !== 'operator_broadcast'
          && job.data.kind !== 'recovery_link'
          && job.data.kind !== 'organizer_return'
          && job.data.kind !== 'operator_alert'
          && job.data.kind !== 'operator_summary_sweep'
          && job.data.initiativeId === initiativeId,
      )
      .map((job) => job.remove()),
  );
}
