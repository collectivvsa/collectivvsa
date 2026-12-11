// A notice to one member that the organizing team wrote to them, or that their app received the group's
// keys. The member is found through the message or key request, by a database function that answers
// only while the notice still applies. The words name neither the team nor a meeting.
import { copyFor, resolveLocale } from '../i18n/locale.js';
import { EmailSendError } from './emailSender.js';
import type { NotificationWorkerDeps } from './processDigest.js';
import { sendOnePush } from './processDigest.js';
import type { MemberNotice } from './queue.js';
import { markAddressUndeliverable } from './undeliverable.js';

interface DeliveryRow {
  channel: 'email' | 'push';
  notify_value_enc: Buffer | null;
  contact_dek_ref: string;
  notify_lang: string | null;
  push_id: string | null;
  endpoint_hash: string | null;
  subscription_enc: Buffer | null;
  initiative_id: string;
  owner_role: string | null;
}

// Email goes as an ordinary update email and push to the member's devices, each in the language stored
// with that contact. One failing channel does not stop the other.
export async function processMemberNotice(deps: NotificationWorkerDeps, job: { notice: MemberNotice; ref: string }): Promise<void> {
  const { rows } = await deps.db.query<DeliveryRow>('select * from member_notice_delivery($1, $2)', [job.notice, job.ref]);
  const messageFor = (lang: string | null): string => {
    const digest = copyFor(resolveLocale(lang)).digest;
    return job.notice === 'team_message' ? digest.memberNoticeTeam : digest.memberNoticeKeyArrived;
  };
  for (const row of rows) {
    if (row.channel === 'email' && row.notify_value_enc) {
      try {
        const to = await deps.keyManager.unwrapDek(row.contact_dek_ref, row.notify_value_enc);
        await deps.emailSender.sendNotificationDigest({ to, message: messageFor(row.notify_lang), locale: resolveLocale(row.notify_lang) });
      } catch (err) {
        if (err instanceof EmailSendError && err.recipientInactive) {
          await markAddressUndeliverable(deps, 'participants', row.notify_value_enc).catch(() => undefined);
        }
        if (deps.logger) deps.logger.warn({ err }, 'member notice could not be emailed');
      }
    } else if (row.channel === 'push' && row.push_id && row.subscription_enc && row.endpoint_hash) {
      await sendOnePush(
        deps,
        {
          id: row.push_id,
          endpointHash: row.endpoint_hash,
          subscriptionEnc: row.subscription_enc,
          contactDekRef: row.contact_dek_ref,
          initiativeId: row.initiative_id,
          ownerRole: 'participant',
          notifyLang: row.notify_lang,
        },
        (locale) => ({ title: copyFor(locale).push.title, body: messageFor(locale) }),
      );
    }
  }
  if (job.notice === 'team_message') await deps.db.query('select member_notice_done($1, $2)', [job.notice, job.ref]);
}
