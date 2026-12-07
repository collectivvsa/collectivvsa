import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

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
  | { kind: 'member_notice'; initiativeId: string; notice: MemberNotice; ref: string };

export type MemberNotice = 'team_message' | 'key_arrived';

export type SeatRequestStage = 'requested' | 'approved';

export function createNotificationQueue(connection: Redis, prefix: string): Queue<NotificationDigestJobData> {
  return new Queue<NotificationDigestJobData>(NOTIFICATION_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      removeOnComplete: 1000,
      removeOnFail: 2000,
    },
  });
}

export async function enqueueNotificationDigest(
  queue: Queue<NotificationDigestJobData>,
  data: NotificationDigestJobData,
): Promise<void> {
  await queue.add('digest', data);
}

export const KEY_WAITING_DELAY_MS = 30 * 60_000;

export const keyWaitingMarker = (initiativeId: string, day: string): string => `reminder:key-waiting:${initiativeId}:${day}`;

export async function enqueueKeyWaitingCheck(queue: Queue<NotificationDigestJobData>, initiativeId: string, now = Date.now()): Promise<void> {
  const runSlot = Math.ceil((now + KEY_WAITING_DELAY_MS) / KEY_WAITING_DELAY_MS);
  await queue.add('digest', { kind: 'key_waiting', initiativeId }, { delay: runSlot * KEY_WAITING_DELAY_MS - now, jobId: `key-waiting-${initiativeId}-${runSlot}` });
}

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

export async function enqueueMemberNotice(
  queue: Queue<NotificationDigestJobData>,
  params: { initiativeId: string; notice: MemberNotice; ref: string },
): Promise<void> {
  await queue.add('digest', { kind: 'member_notice', ...params }, { jobId: `member-notice-${params.notice}-${params.ref}` });
}

export async function enqueueBroadcastDigest(
  queue: Queue<NotificationDigestJobData>,
  broadcastId: string,
): Promise<void> {
  await queue.add('digest', { kind: 'operator_broadcast', broadcastId });
}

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
          && job.data.initiativeId === initiativeId,
      )
      .map((job) => job.remove()),
  );
}
