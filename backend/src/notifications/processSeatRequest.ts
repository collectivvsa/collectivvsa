// Tells the sitting organizer, by email and push, that a co-organizer asked to take the organizer seat,
// or that a second one approved and the wait began. Nothing about who asked is read, and the message
// carries no link.
import type { NotificationWorkerDeps } from './processDigest.js';
import { sendPushTo } from './processDigest.js';
import { EmailSendError } from './emailSender.js';
import { markAddressUndeliverable } from './undeliverable.js';
import type { SeatRequestStage } from './queue.js';
import { copyFor, resolveLocale, type Locale } from '../i18n/locale.js';
import { formatNoticeDate } from '../i18n/dates.js';
import { REISSUE_WINDOW_DAYS } from '../auth/organizerKeyReissue.js';

interface OrganizerContactRow {
  notify_email_enc: Buffer;
  contact_dek_ref: string;
  notify_lang: string | null;
}

async function initiativeStillOpen(deps: NotificationWorkerDeps, initiativeId: string): Promise<boolean> {
  const { rows } = await deps.db.query("select 1 from initiatives where id = $1 and status <> 'closing'", [initiativeId]);
  return rows.length > 0;
}

// The email goes to the organizer's stored address whether or not updates are on, in their language,
// since it is a security notice. Nothing is sent once the group is closing.
export async function processSeatRequestNotice(
  deps: NotificationWorkerDeps,
  job: { initiativeId: string; stage: SeatRequestStage; eligibleAt: string | null },
): Promise<void> {
  const stillOpen = () => initiativeStillOpen(deps, job.initiativeId);
  if (!(await stillOpen())) return;

  const eligibleAt = job.eligibleAt === null ? null : new Date(job.eligibleAt);

  const { rows } = await deps.db.query<OrganizerContactRow>(
    `select oc.notify_email_enc, i.contact_dek_ref, oc.notify_lang
       from organizer_contacts oc
       join initiatives i on i.id = oc.initiative_id
      where oc.initiative_id = $1
        and oc.notify_email
        and oc.notify_email_enc is not null
        and i.status <> 'closing'`,
    [job.initiativeId],
  );
  const contact = rows[0];
  if (contact) {
    try {
      const to = await deps.keyManager.unwrapDek(contact.contact_dek_ref, contact.notify_email_enc);
      const locale = resolveLocale(contact.notify_lang);
      await deps.emailSender.sendSeatRequestNotice(
        job.stage === 'requested'
          ? { to, locale, stage: 'requested', windowDays: REISSUE_WINDOW_DAYS }
          : { to, locale, stage: 'approved', eligibleAt },
      );
    } catch (err) {
      if (err instanceof EmailSendError && err.recipientInactive) {
        await markAddressUndeliverable(deps, 'organizer_contacts', contact.notify_email_enc);
      }
      if (deps.logger) deps.logger.warn({ err }, 'organizer seat notice could not be emailed');
      else console.warn('[notification] organizer seat notice could not be emailed');
    }
  }

  const when = (locale: Locale): string | null => (eligibleAt ? formatNoticeDate(eligibleAt, locale) : null);
  await sendPushTo(
    deps,
    { initiativeId: job.initiativeId, participants: false, organizer: true },
    (locale) => {
      const push = copyFor(locale).push;
      return {
        title: push.title,
        body: job.stage === 'requested' ? push.seatRequestedBody : push.seatApprovedBody(when(locale)),
      };
    },
    stillOpen,
  );
}
