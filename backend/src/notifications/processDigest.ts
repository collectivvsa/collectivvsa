// The notification sender's main job: fixed notices about a group's events and reminders, and operator
// broadcasts. Each contact is decrypted with the group's contact key just before its send, and the
// logs hold counts only.
import { processOperatorAlert, processOperatorSummarySweep } from './processOperatorNotice.js';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import type { NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import type { EmailSender } from './emailSender.js';
import { EmailSendError } from './emailSender.js';
import type { SmsSender } from './smsSender.js';
import { keyWaitingMarker, type InitiativeDigestKind, type NotificationDigestJobData } from './queue.js';
import { getBroadcastForDigest } from '../broadcasts/repository.js';
import {
  deletePushSubscriptionById,
  findPushSubscriptionByEndpointHash,
  listPushSubscriptionsForRecipients,
  type PushSubscriptionRow,
} from '../push/repository.js';
import type { PushSendResult, PushSender, PushSubscriptionData } from './pushSender.js';
import { copyFor, resolveLocale, type Locale } from '../i18n/locale.js';
import { markAddressUndeliverable, type UndeliverableTable } from './undeliverable.js';
import { processRecoveryLink } from './processRecoveryLink.js';
import { processOrganizerReturn } from './processOrganizerReturn.js';
import { processSeatRequestNotice } from './processSeatRequest.js';
import { processMemberNotice } from './processMemberNotice.js';

export interface NotificationWorkerDeps {
  db: Pool;
  claimOnce?: (key: string, ttlSeconds: number) => Promise<boolean>;
  keyManager: NotificationWorkerKeyManager;
  emailSender: EmailSender;
  smsSender: SmsSender;
  pushSender: PushSender;
  logger?: Logger;
  frontendOrigin?: string;
  operatorConsoleOrigin?: string | null;
}

const pushTitleFor = (locale: Locale): string => copyFor(locale).push.title;

interface OptedInContactRow {
  notify_method: 'email' | 'phone';
  notify_value_enc: Buffer;
  contact_dek_ref: string;
  initiative_id?: string;
  notify_lang: string | null;
  source: 'participant' | 'organizer_contact';
}

type Kind = InitiativeDigestKind;

// Who gets each notice. Event notices go to members, the strike and meeting reminders to members and
// the organizer, and the rest to the organizer alone.
const KIND_RECIPIENTS: Record<Kind, { participants: boolean; organizer: boolean }> = {
  update: { participants: true, organizer: false },
  poll: { participants: true, organizer: false },
  strike_scheduled: { participants: true, organizer: false },
  strike_cancelled: { participants: true, organizer: false },
  strike_completed: { participants: true, organizer: false },
  meeting_scheduled: { participants: true, organizer: false },
  meeting_cancelled: { participants: true, organizer: false },
  meeting_completed: { participants: true, organizer: false },
  union_drive_started: { participants: true, organizer: false },
  document_created: { participants: true, organizer: false },
  closure: { participants: true, organizer: false },
  strike_reminder: { participants: true, organizer: true },
  meeting_reminder: { participants: true, organizer: true },
  checkin_reminder: { participants: false, organizer: true },
  inactivity_warning: { participants: false, organizer: true },
  code_join_burst: { participants: false, organizer: true },
  key_waiting: { participants: false, organizer: true },
};

// The text is a fixed sentence per kind of notice, in the recipient's notification language, never a
// post's title, text or question.
function digestMessage(kind: Kind, locale: Locale): string {
  const digest = copyFor(locale).digest;
  switch (kind) {
    case 'poll':
      return digest.poll;
    case 'strike_scheduled':
      return digest.strikeScheduled;
    case 'strike_cancelled':
      return digest.strikeCancelled;
    case 'strike_completed':
      return digest.strikeCompleted;
    case 'meeting_scheduled':
      return digest.meetingScheduled;
    case 'meeting_cancelled':
      return digest.meetingCancelled;
    case 'meeting_completed':
      return digest.meetingCompleted;
    case 'union_drive_started':
      return digest.unionDriveStarted;
    case 'document_created':
      return digest.documentCreated;
    case 'closure':
      return digest.closure;
    case 'strike_reminder':
      return digest.strikeReminder;
    case 'meeting_reminder':
      return digest.meetingReminder;
    case 'checkin_reminder':
      return digest.checkinReminder;
    case 'inactivity_warning':
      return digest.inactivityWarning;
    case 'code_join_burst':
      return digest.codeJoinBurst;
    case 'key_waiting':
      return digest.keyWaiting;
    case 'update':
    default:
      return digest.update;
  }
}

const SEND_CONCURRENCY = 20;

// Sending stops once a group starts closing, checked before any contact is decrypted and before each
// batch of 20. The closure notice's email is the exception: it goes on until the group's row is deleted.
async function initiativeStillOpen(deps: NotificationWorkerDeps, initiativeId: string): Promise<boolean> {
  const { rows } = await deps.db.query("select 1 from initiatives where id = $1 and status <> 'closing'", [initiativeId]);
  return rows.length > 0;
}

async function initiativeRowExists(deps: NotificationWorkerDeps, initiativeId: string): Promise<boolean> {
  const { rows } = await deps.db.query('select 1 from initiatives where id = $1', [initiativeId]);
  return rows.length > 0;
}

// Each email or phone contact is decrypted just before its own send, at most 20 at once. In production
// SMS has no provider, so a phone recipient is skipped. A failed send skips that recipient only, and an
// address the provider refused for good is marked.
async function sendDigestTo(
  deps: NotificationWorkerDeps,
  rows: OptedInContactRow[],
  bodyFor: (locale: Locale) => string,
  shouldContinue?: () => Promise<boolean>,
  filterChunk?: (rows: OptedInContactRow[]) => Promise<OptedInContactRow[]>,
): Promise<void> {
  let skipped = 0;
  const send = async (row: OptedInContactRow) => {
    const value = await deps.keyManager.unwrapDek(row.contact_dek_ref, row.notify_value_enc);
    const locale = resolveLocale(row.notify_lang);
    const message = bodyFor(locale);
    if (row.notify_method === 'email') {
      await deps.emailSender.sendNotificationDigest({ to: value, message, locale });
    } else {
      await deps.smsSender.sendNotificationDigest({ to: value, message });
    }
  };
  const runOne = (row: OptedInContactRow) =>
    send(row).catch(async (err: unknown) => {
      skipped += 1;
      if (err instanceof EmailSendError && err.recipientInactive && row.notify_method === 'email') {
        await markAddressUndeliverable(deps, undeliverableTable(row), row.notify_value_enc);
      }
    });
  for (let i = 0; i < rows.length; i += SEND_CONCURRENCY) {
    if (shouldContinue && !(await shouldContinue())) break;
    const chunk = rows.slice(i, i + SEND_CONCURRENCY);
    await Promise.all((filterChunk ? await filterChunk(chunk) : chunk).map(runOne));
  }
  if (skipped > 0) {
    if (deps.logger) deps.logger.warn({ skipped }, 'notification digest skipped undeliverable recipients');
    else console.warn(`[notification] digest skipped ${skipped} undeliverable recipient(s)`);
  }
}

function undeliverableTable(row: OptedInContactRow): UndeliverableTable {
  return row.source === 'organizer_contact' ? 'organizer_contacts' : 'participants';
}

// One push to one device. Its subscription is decrypted with the group's contact key, and the push opens
// the recipient's dashboard, so its path carries the group's ID. A device reported gone is removed.
export async function sendOnePush(
  deps: NotificationWorkerDeps,
  row: PushSubscriptionRow,
  contentFor: (locale: Locale) => { title: string; body: string },
): Promise<'sent' | 'gone' | 'undecryptable' | 'failed'> {
  let subscription: PushSubscriptionData;
  try {
    subscription = JSON.parse(await deps.keyManager.unwrapDek(row.contactDekRef, row.subscriptionEnc)) as PushSubscriptionData;
  } catch {
    return 'undecryptable';
  }
  let result: PushSendResult;
  try {
    result = await deps.pushSender.sendNotification({
      subscription,
      payload: { ...contentFor(resolveLocale(row.notifyLang)), url: `/${row.ownerRole}/${row.initiativeId}` },
    });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (deps.logger) deps.logger.warn({ ...(typeof status === 'number' ? { status } : {}) }, 'push send failed');
    return 'failed';
  }
  if (result === 'gone') {
    await deletePushSubscriptionById(deps.db, row.id).catch(() => undefined);
    return 'gone';
  }
  return 'sent';
}

// Pushes go to the group's subscribed devices by role, each in the device's own language. Logs hold
// counts and the push service's status code only.
export async function sendPushTo(
  deps: NotificationWorkerDeps,
  opts: { initiativeId?: string; participants: boolean; organizer: boolean; includeClosing?: boolean },
  contentFor: (locale: Locale) => { title: string; body: string },
  shouldContinue?: () => Promise<boolean>,
  filterChunk?: (rows: PushSubscriptionRow[]) => Promise<PushSubscriptionRow[]>,
): Promise<void> {
  const subs = await listPushSubscriptionsForRecipients(deps.db, opts);
  const counts = { sent: 0, gone: 0, undecryptable: 0, failed: 0 };
  const sendOne = async (row: PushSubscriptionRow) => {
    counts[await sendOnePush(deps, row, contentFor)] += 1;
  };
  for (let i = 0; i < subs.length; i += SEND_CONCURRENCY) {
    if (shouldContinue && !(await shouldContinue())) break;
    const chunk = subs.slice(i, i + SEND_CONCURRENCY);
    await Promise.all((filterChunk ? await filterChunk(chunk) : chunk).map(sendOne));
  }
  const summary = { ...counts, candidates: subs.length };
  if (deps.logger) deps.logger.info(summary, 'push fan-out');
  else console.log('[notification] push fan-out', JSON.stringify(summary));
}

async function newcomerStillWaiting(deps: NotificationWorkerDeps, initiativeId: string): Promise<boolean> {
  const { rows } = await deps.db.query<{ waiting: boolean }>(
    `select exists (
       select 1 from group_key_requests r
        where r.initiative_id = $1 and r.status = 'waiting' and r.created_at <= now() - interval '29 minutes'
          and not exists (select 1 from group_key_answers a where a.request_id = r.id)
     ) as waiting`,
    [initiativeId],
  );
  return rows[0]?.waiting === true;
}

// Runs one job. A test push goes only to the device that asked for it. Reset links, rejoin messages,
// member notices, seat notices and operators' own notices have their own senders.
export async function processNotificationDigest(
  deps: NotificationWorkerDeps,
  data: NotificationDigestJobData,
): Promise<void> {
  if (data.kind === 'operator_broadcast') {
    await processBroadcastDigest(deps, data.broadcastId);
    return;
  }

  if (data.kind === 'test_push') {
    const row = await findPushSubscriptionByEndpointHash(deps.db, data);
    if (!row) return;
    await sendOnePush(deps, row, (locale) => ({
      title: copyFor(locale).push.testTitle,
      body: copyFor(locale).push.testBody,
    }));
    return;
  }

  if (data.kind === 'recovery_link') {
    if (!deps.frontendOrigin) {
      if (deps.logger) deps.logger.error('recovery link job needs frontendOrigin, which was not configured');
      return;
    }
    await processRecoveryLink({ ...deps, frontendOrigin: deps.frontendOrigin }, data.selector);
    return;
  }

  if (data.kind === 'organizer_return') {
    if (!deps.frontendOrigin) {
      if (deps.logger) deps.logger.error('organizer return job needs frontendOrigin, which was not configured');
      return;
    }
    await processOrganizerReturn({ ...deps, frontendOrigin: deps.frontendOrigin }, data.returnId);
    return;
  }

  if (data.kind === 'member_notice') {
    await processMemberNotice(deps, data);
    return;
  }

  if (data.kind === 'operator_alert') {
    await processOperatorAlert(deps, data.alert);
    return;
  }

  if (data.kind === 'operator_summary_sweep') {
    await processOperatorSummarySweep(deps);
    return;
  }

  if (data.kind === 'organizer_seat_request') {
    await processSeatRequestNotice(deps, data);
    return;
  }

  const stillSendable =
    data.kind === 'closure'
      ? () => initiativeRowExists(deps, data.initiativeId)
      : () => initiativeStillOpen(deps, data.initiativeId);
  if (!(await stillSendable())) return;
  const shouldContinue = stillSendable;

  // The key-waiting notice is sent only while a newcomer's key request has waited 30 minutes or more with
  // no answer, and at most once a day per group.
  if (data.kind === 'key_waiting') {
    if (!(await newcomerStillWaiting(deps, data.initiativeId))) return;
    if (!deps.claimOnce) return;
    const day = new Date().toISOString().slice(0, 10);
    if (!(await deps.claimOnce(keyWaitingMarker(data.initiativeId, day), 2 * 24 * 3600))) return;
  }

  // A group closed automatically for inactivity also tells its organizer.
  const automaticClosure = data.kind === 'closure' && data.reason === 'inactivity';
  const recipients = automaticClosure ? { participants: true, organizer: true } : KIND_RECIPIENTS[data.kind];
  const bodyFor = (locale: Locale): string =>
    automaticClosure ? copyFor(locale).digest.closureInactivity : digestMessage(data.kind, locale);

  const rows: OptedInContactRow[] = [];

  // Email goes to those with email and updates on, and a phone number is read for those with phone on.
  // The key-waiting notice also reaches the co-organizers by email.
  if (recipients.participants) {
    const { rows: participantRows } = await deps.db.query<OptedInContactRow>(
      `select 'email' as notify_method, 'participant' as source, p.notify_email_enc as notify_value_enc, i.contact_dek_ref, p.notify_lang
       from participants p
       join initiatives i on i.id = p.initiative_id
       where p.initiative_id = $1 and p.notify_email and p.notify_email_digests and p.notify_email_enc is not null
       union all
       select 'phone', 'participant', p.notify_phone_enc, i.contact_dek_ref, p.notify_lang
       from participants p
       join initiatives i on i.id = p.initiative_id
       where p.initiative_id = $1 and p.notify_phone and p.notify_phone_enc is not null`,
      [data.initiativeId],
    );
    rows.push(...participantRows);
  }

  if (recipients.organizer) {
    const { rows: organizerRows } = await deps.db.query<OptedInContactRow>(
      `select 'email' as notify_method, 'organizer_contact' as source, oc.notify_email_enc as notify_value_enc, i.contact_dek_ref, oc.notify_lang
       from organizer_contacts oc
       join initiatives i on i.id = oc.initiative_id
       where oc.initiative_id = $1 and oc.notify_email and oc.notify_email_digests and oc.notify_email_enc is not null
       union all
       select 'phone', 'organizer_contact', oc.notify_phone_enc, i.contact_dek_ref, oc.notify_lang
       from organizer_contacts oc
       join initiatives i on i.id = oc.initiative_id
       where oc.initiative_id = $1 and oc.notify_phone and oc.notify_phone_enc is not null`,
      [data.initiativeId],
    );
    rows.push(...organizerRows);
  }

  if (data.kind === 'key_waiting') {
    const { rows: coOrganizerRows } = await deps.db.query<OptedInContactRow>(
      `select 'email' as notify_method, 'participant' as source, p.notify_email_enc as notify_value_enc, i.contact_dek_ref, p.notify_lang
       from participants p
       join initiatives i on i.id = p.initiative_id
       where p.initiative_id = $1 and p.co_organizer_state = 'accepted' and p.notify_email and p.notify_email_digests and p.notify_email_enc is not null`,
      [data.initiativeId],
    );
    rows.push(...coOrganizerRows);
  }

  await sendDigestTo(deps, rows, bodyFor, shouldContinue);
  await sendPushTo(
    deps,
    { initiativeId: data.initiativeId, participants: recipients.participants, organizer: recipients.organizer, includeClosing: data.kind === 'closure' },
    (locale) => ({ title: pushTitleFor(locale), body: bodyFor(locale) }),
    shouldContinue,
  );
}

// A broadcast sends the operator's own text to every member and organizer who gets notifications, in
// every group that is not closing, checked again for each batch. It is read at send time, so a
// retracted or expired broadcast sends nothing.
async function processBroadcastDigest(deps: NotificationWorkerDeps, broadcastId: string): Promise<void> {
  const broadcast = await getBroadcastForDigest(deps.db, broadcastId);
  if (!broadcast || !broadcast.active) return;
  if (broadcast.expiresAt && broadcast.expiresAt.getTime() <= Date.now()) return;

  const { rows: participantRows } = await deps.db.query<OptedInContactRow>(
    `select 'email' as notify_method, 'participant' as source, p.notify_email_enc as notify_value_enc, i.contact_dek_ref, p.notify_lang, i.id as initiative_id
     from participants p
     join initiatives i on i.id = p.initiative_id
     where p.notify_email and p.notify_email_digests and p.notify_email_enc is not null and i.status <> 'closing'
     union all
     select 'phone', 'participant', p.notify_phone_enc, i.contact_dek_ref, p.notify_lang, i.id
     from participants p
     join initiatives i on i.id = p.initiative_id
     where p.notify_phone and p.notify_phone_enc is not null and i.status <> 'closing'`,
  );
  const { rows: organizerRows } = await deps.db.query<OptedInContactRow>(
    `select 'email' as notify_method, 'organizer_contact' as source, oc.notify_email_enc as notify_value_enc, i.contact_dek_ref, oc.notify_lang, i.id as initiative_id
     from organizer_contacts oc
     join initiatives i on i.id = oc.initiative_id
     where oc.notify_email and oc.notify_email_digests and oc.notify_email_enc is not null and i.status <> 'closing'
     union all
     select 'phone', 'organizer_contact', oc.notify_phone_enc, i.contact_dek_ref, oc.notify_lang, i.id
     from organizer_contacts oc
     join initiatives i on i.id = oc.initiative_id
     where oc.notify_phone and oc.notify_phone_enc is not null and i.status <> 'closing'`,
  );

  const stillLive = async (ids: string[]): Promise<Set<string>> => {
    if (ids.length === 0) return new Set();
    const { rows } = await deps.db.query<{ id: string }>(
      `select id from initiatives where id = any($1::text[]) and status <> 'closing'`,
      [ids],
    );
    return new Set(rows.map((r) => r.id));
  };
  await sendDigestTo(deps, [...participantRows, ...organizerRows], () => broadcast.body, undefined, async (chunk) => {
    const live = await stillLive([...new Set(chunk.map((r) => r.initiative_id).filter((id): id is string => !!id))]);
    return chunk.filter((r) => !r.initiative_id || live.has(r.initiative_id));
  });
  await sendPushTo(deps, { participants: true, organizer: true }, (locale) => ({ title: pushTitleFor(locale), body: broadcast.body }), undefined, async (chunk) => {
    const live = await stillLive([...new Set(chunk.map((r) => r.initiativeId))]);
    return chunk.filter((r) => live.has(r.initiativeId));
  });
}
