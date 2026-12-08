// When the email provider refuses an address for good, updates to it stop and the time of the first
// refusal is kept. The address itself stays. The row is found by its stored ciphertext, never by the
// member's ID, and the log names only the table.
import type { Pool } from 'pg';
import type { Logger } from 'pino';

export type UndeliverableTable = 'participants' | 'organizer_contacts';

export async function markAddressUndeliverable(
  deps: { db: Pool; logger?: Logger },
  table: UndeliverableTable,
  notifyEmailEnc: Buffer,
): Promise<void> {
  try {
    await deps.db.query(
      `update ${table}
          set notify_email_digests = false,
              notify_email_undeliverable_at = coalesce(notify_email_undeliverable_at, now())
        where notify_email_enc = $1`,
      [notifyEmailEnc],
    );
    if (deps.logger) deps.logger.warn({ table }, 'notification address marked undeliverable by the provider');
  } catch (err) {
    if (deps.logger) deps.logger.warn({ err, table }, 'could not mark a rejected address undeliverable');
  }
}
