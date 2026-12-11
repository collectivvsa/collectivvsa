// An operator's own notification email and choices, read and saved for their own account only.
import type { Pool } from 'pg';
import { localDateHour } from '../notifications/processOperatorNotice.js';
import { resolveLocale, type Locale } from '../i18n/locale.js';

export interface OperatorNotificationSettings {
  notifyEmail: string | null;
  notifyContactUs: boolean;
  notifyReports: boolean;
  summaryHour: number | null;
  summaryTimeZone: string | null;
  language: Locale;
}

export const NOTIFY_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SettingsProblem = 'invalid_email' | 'invalid_time_zone' | 'summary_incomplete' | 'notify_email_required';

export function settingsProblem(s: OperatorNotificationSettings, now: Date = new Date()): SettingsProblem | null {
  if (s.notifyEmail !== null && !NOTIFY_EMAIL.test(s.notifyEmail)) return 'invalid_email';
  if ((s.summaryHour === null) !== (s.summaryTimeZone === null)) return 'summary_incomplete';
  if (s.summaryTimeZone !== null && localDateHour(now, s.summaryTimeZone) === null) return 'invalid_time_zone';
  if (s.notifyEmail === null && (s.notifyContactUs || s.notifyReports || s.summaryHour !== null)) return 'notify_email_required';
  return null;
}

export async function getOperatorNotificationSettings(db: Pool, adminId: string): Promise<OperatorNotificationSettings | null> {
  const { rows } = await db.query<{
    notify_email: string | null;
    notify_contact_us: boolean;
    notify_reports: boolean;
    summary_hour: number | null;
    summary_time_zone: string | null;
    notify_lang: string | null;
  }>(
    'select notify_email, notify_contact_us, notify_reports, summary_hour, summary_time_zone, notify_lang from admin_accounts where id = $1',
    [adminId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    notifyEmail: row.notify_email,
    notifyContactUs: row.notify_contact_us,
    notifyReports: row.notify_reports,
    summaryHour: row.summary_hour,
    summaryTimeZone: row.summary_time_zone,
    language: resolveLocale(row.notify_lang),
  };
}

export async function saveOperatorNotificationSettings(
  db: Pool,
  adminId: string,
  s: OperatorNotificationSettings,
  now: Date = new Date(),
): Promise<void> {
  const local = s.summaryHour !== null && s.summaryTimeZone !== null ? localDateHour(now, s.summaryTimeZone) : null;
  const passedToday = local !== null && s.summaryHour !== null && local.hour >= s.summaryHour ? local.date : null;
  await db.query(
    `update admin_accounts
        set notify_email = $2, notify_contact_us = $3, notify_reports = $4, summary_hour = $5, summary_time_zone = $6,
            notify_lang = $8,
            summary_sent_on = case
              when $5::smallint is null then null
              when $7::date is not null then greatest(coalesce(summary_sent_on, $7::date), $7::date)
              else summary_sent_on
            end
      where id = $1`,
    [adminId, s.notifyEmail, s.notifyContactUs, s.notifyReports, s.summaryHour, s.summaryTimeZone, passedToday, s.language],
  );
}
