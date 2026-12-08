// The organizer's own notification settings: which channels are on, the language notifications are
// written in, and the email address and phone number, each encrypted before it is stored.
import type { Pool, PoolClient } from 'pg';
import { NOTIFY_PREFS_OFF, type NotifyPrefsState } from '../notifications/notifyPrefs.js';

type Queryable = Pool | PoolClient;

// The web server may write the encrypted email address and phone number but has no permission to read them
// back. The notification sender reads them to send. The reply carries only the flags and the language.
export async function setOrganizerContact(
  client: Queryable,
  initiativeId: string,
  values: { emailEnc?: Buffer | null; emailDigests?: boolean; phoneEnc?: Buffer | null; lang?: string | null },
): Promise<{
  notifyEmail: boolean;
  notifyEmailDigests: boolean;
  notifyPhone: boolean;
  notifyLang: string | null;
}> {
  await client.query(
    `insert into organizer_contacts (initiative_id)
     values ($1)
     on conflict (initiative_id) do nothing`,
    [initiativeId],
  );
  const sets: string[] = [];
  const params: unknown[] = [initiativeId];
  const push = (column: string, value: unknown): void => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (values.emailEnc !== undefined) {
    push('notify_email', values.emailEnc !== null);
    push('notify_email_enc', values.emailEnc);
    push('notify_email_undeliverable_at', null);
  }
  const emailDigests = values.emailEnc === null ? true : values.emailDigests;
  if (emailDigests !== undefined) push('notify_email_digests', emailDigests);
  else if (values.emailEnc !== undefined) {
    sets.push(
      'notify_email_digests = case when notify_email_undeliverable_at is not null'
        + ' then true else notify_email_digests end',
    );
  }
  if (values.phoneEnc !== undefined) {
    push('notify_phone', values.phoneEnc !== null);
    push('notify_phone_enc', values.phoneEnc);
  }
  if (values.lang !== undefined) push('notify_lang', values.lang);

  const columns = 'notify_email, notify_email_digests, notify_phone, notify_lang';
  const { rows } = await client.query<{
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_phone: boolean;
    notify_lang: string | null;
  }>(
    sets.length === 0
      ? `select ${columns} from organizer_contacts where initiative_id = $1`
      : `update organizer_contacts set ${sets.join(', ')}
          where initiative_id = $1
          returning ${columns}`,
    params,
  );
  const row = rows[0];
  return {
    notifyEmail: row?.notify_email ?? false,
    notifyEmailDigests: row?.notify_email_digests ?? true,
    notifyPhone: row?.notify_phone ?? false,
    notifyLang: row?.notify_lang ?? null,
  };
}

// Reads which channels the organizer has on and the language, never the address or the number.
export async function getOrganizerNotifyPrefs(client: Queryable, initiativeId: string): Promise<NotifyPrefsState> {
  const { rows } = await client.query<{
    notify_email: boolean;
    notify_email_digests: boolean;
    notify_phone: boolean;
    notify_lang: string | null;
  }>(
    'select notify_email, notify_email_digests, notify_phone, notify_lang from organizer_contacts where initiative_id = $1',
    [initiativeId],
  );
  const row = rows[0];
  return row
    ? {
        email: row.notify_email,
        emailDigests: row.notify_email_digests,
        phone: row.notify_phone,
        lang: row.notify_lang,
      }
    : NOTIFY_PREFS_OFF;
}
