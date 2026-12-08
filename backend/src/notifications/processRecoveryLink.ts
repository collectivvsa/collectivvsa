// Sends a reset link to a member's or organizer's own notification email, by email only. The job holds
// only the request's selector, and nothing is sent once the request has expired or the group is
// closing.
import type { NotificationWorkerDeps } from './processDigest.js';
import { EmailSendError } from './emailSender.js';
import { markAddressUndeliverable } from './undeliverable.js';

interface PendingRecoveryRow {
  token: string;
  participant_id: string | null;
  organizer_credential_id: string | null;
  initiative_id: string;
}

interface ContactRow {
  notify_value_enc: Buffer;
  contact_dek_ref: string;
}

// The link carries its token in the query string and opens the member's or organizer's reset screen.
function recoveryUrl(frontendOrigin: string, isOrganizer: boolean, token: string): string {
  const path = isOrganizer ? '/organizer/recover' : '/participant/recover';
  return `${frontendOrigin}${path}?token=${encodeURIComponent(token)}`;
}

// The address is found through a database function keyed by the request's selector, since this role
// cannot read member IDs, and decrypted with the group's contact key just before sending.
export async function processRecoveryLink(
  deps: NotificationWorkerDeps & { frontendOrigin: string },
  selector: string,
): Promise<void> {
  const { rows } = await deps.db.query<PendingRecoveryRow>(
    `select token, participant_id, organizer_credential_id, initiative_id
       from recovery_requests where selector = $1 and expires_at > now()`,
    [selector],
  );
  const request = rows[0];
  if (!request) return;

  const { rows: liveRows } = await deps.db.query<{ id: string }>(
    `select id from initiatives where id = $1 and status <> 'closing'`,
    [request.initiative_id],
  );
  if (liveRows.length === 0) return;

  const isOrganizer = request.organizer_credential_id !== null;
  const { rows: contactRows } = await deps.db.query<ContactRow>(
    'select notify_email_enc as notify_value_enc, contact_dek_ref from recovery_contact_for_selector($1)',
    [selector],
  );
  const contact = contactRows[0];
  if (!contact) return;

  try {
    const to = await deps.keyManager.unwrapDek(contact.contact_dek_ref, contact.notify_value_enc);
    await deps.emailSender.sendRecoveryLink({
      to,
      url: recoveryUrl(deps.frontendOrigin, isOrganizer, request.token),
    });
  } catch (err) {
    if (err instanceof EmailSendError && err.recipientInactive) {
      await markAddressUndeliverable(deps, isOrganizer ? 'organizer_contacts' : 'participants', contact.notify_value_enc);
    }
    if (deps.logger) deps.logger.warn({ err }, 'recovery link could not be delivered');
    else console.warn('[notification] recovery link could not be delivered');
  }
}
