// A former organizer's rejoin message, to the personal email on their own member row: a single-use
// proof link, or the notice that someone asked to rejoin with their old organizer key. A database
// function finds it by request and answers nothing once the request is decided.
import type { NotificationWorkerDeps } from './processDigest.js';
import { EmailSendError } from './emailSender.js';
import { markAddressUndeliverable } from './undeliverable.js';
import { RETURN_WAIT_VERIFIED_DAYS } from '../auth/organizerReturn.js';

interface DeliveryRow {
  purpose: 'link' | 'notice';
  link_token: string | null;
  notify_email_enc: Buffer;
  contact_dek_ref: string;
}

function returnUrl(frontendOrigin: string, token: string): string {
  return `${frontendOrigin}/organizer/return?token=${encodeURIComponent(token)}`;
}

// The address is decrypted with the group's contact key just before sending. A permanent refusal by
// the provider is recorded, and the log holds no address or ID.
export async function processOrganizerReturn(
  deps: NotificationWorkerDeps & { frontendOrigin: string },
  returnId: string,
): Promise<void> {
  const { rows } = await deps.db.query<DeliveryRow>(
    'select purpose, link_token, notify_email_enc, contact_dek_ref from organizer_return_delivery($1)',
    [returnId],
  );
  const row = rows[0];
  if (!row) return;

  try {
    const to = await deps.keyManager.unwrapDek(row.contact_dek_ref, row.notify_email_enc);
    if (row.purpose === 'link' && row.link_token) {
      await deps.emailSender.sendReturnLink({
        to,
        url: returnUrl(deps.frontendOrigin, row.link_token),
        waitDays: RETURN_WAIT_VERIFIED_DAYS,
      });
    } else if (row.purpose === 'notice') {
      await deps.emailSender.sendReturnNotice({ to });
    }
  } catch (err) {
    if (err instanceof EmailSendError && err.recipientInactive) {
      await markAddressUndeliverable(deps, 'participants', row.notify_email_enc);
    }
    if (deps.logger) deps.logger.warn({ err }, 'organizer return message could not be delivered');
    else console.warn('[notification] organizer return message could not be delivered');
  }
}
