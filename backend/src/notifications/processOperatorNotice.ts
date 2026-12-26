// Emails each operator who chose it when a Contact conversation starts waiting or a post is reported, and sends their
// daily summary at the hour they chose. A conversation waiting for the labor organizers is told to them alone, and their summary
// counts only those. The emails name nothing about any group, member or post.
import type { Pool } from 'pg';
import type { NotificationWorkerDeps } from './processDigest.js';
import type { OperatorCaseCounts, ProfessionalCaseCounts } from './emailSender.js';
import type { OperatorAlert } from './queue.js';
import { resolveLocale } from '../i18n/locale.js';

type Deps = Pick<NotificationWorkerDeps, 'db' | 'emailSender' | 'logger' | 'operatorConsoleOrigin'>;

const CHOICE: Record<OperatorAlert, 'notify_contact_us' | 'notify_reports'> = {
  contact_us: 'notify_contact_us',
  report: 'notify_reports',
  professional: 'notify_contact_us',
};
const TOLD: Record<OperatorAlert, 'operator' | 'professional'> = { contact_us: 'operator', report: 'operator', professional: 'professional' };

export async function processOperatorAlert(deps: Deps, alert: OperatorAlert): Promise<void> {
  const { rows } = await deps.db.query<{ notify_email: string; notify_lang: string | null }>(
    `select notify_email, notify_lang from admin_accounts
      where role = $1 and revoked_at is null and notify_email is not null and ${CHOICE[alert]}`,
    [TOLD[alert]],
  );
  let failed = 0;
  for (const row of rows) {
    try {
      await deps.emailSender.sendOperatorNotice({
        to: row.notify_email,
        locale: resolveLocale(row.notify_lang),
        kind: alert,
        consoleUrl: deps.operatorConsoleOrigin ?? null,
      });
    } catch {
      failed += 1;
    }
  }
  deps.logger?.info({ alert, recipients: rows.length, failed }, 'operator alert sent');
}

export function localDateHour(now: Date, timeZone: string): { date: string; hour: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    const year = part('year');
    const month = part('month');
    const day = part('day');
    const hour = Number(part('hour'));
    if (!year || !month || !day || !Number.isInteger(hour)) return null;
    return { date: `${year}-${month}-${day}`, hour };
  } catch {
    return null;
  }
}

export async function operatorCaseCounts(db: Pool, now: Date): Promise<OperatorCaseCounts> {
  const { rows } = await db.query<{ contact_waiting: number; contact_new: number; reports_open: number; reports_new: number }>(
    'select * from operator_case_counts($1)',
    [new Date(now.getTime() - 24 * 60 * 60 * 1000)],
  );
  const r = rows[0];
  return {
    contactWaiting: r?.contact_waiting ?? 0,
    contactNew: r?.contact_new ?? 0,
    reportsOpen: r?.reports_open ?? 0,
    reportsNew: r?.reports_new ?? 0,
  };
}

export async function professionalCaseCounts(db: Pool, now: Date): Promise<ProfessionalCaseCounts> {
  const { rows } = await db.query<ProfessionalCaseCounts>('select * from professional_case_counts($1)', [new Date(now.getTime() - 24 * 60 * 60 * 1000)]);
  return { waiting: rows[0]?.waiting ?? 0, begun: rows[0]?.begun ?? 0 };
}

export async function processOperatorSummarySweep(deps: Deps, now: Date = new Date()): Promise<void> {
  const { rows } = await deps.db.query<{
    id: string;
    role: 'operator' | 'professional';
    notify_email: string;
    notify_lang: string | null;
    summary_hour: number;
    summary_time_zone: string;
    sent_on: string | null;
  }>(
    `select id, role, notify_email, notify_lang, summary_hour, summary_time_zone, to_char(summary_sent_on, 'YYYY-MM-DD') as sent_on
       from admin_accounts
      where role in ('operator', 'professional') and revoked_at is null and notify_email is not null and summary_hour is not null`,
  );
  let counts: OperatorCaseCounts | null = null;
  let theirs: ProfessionalCaseCounts | null = null;
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const local = localDateHour(now, row.summary_time_zone);
    if (!local || local.hour < row.summary_hour || (row.sent_on !== null && row.sent_on >= local.date)) continue;
    const { rowCount } = await deps.db.query(
      `update admin_accounts set summary_sent_on = $2::date
        where id = $1 and (summary_sent_on is null or summary_sent_on < $2::date)`,
      [row.id, local.date],
    );
    if (rowCount !== 1) continue;
    const about =
      row.role === 'professional'
        ? ({ kind: 'professional_summary', counts: (theirs ??= await professionalCaseCounts(deps.db, now)) } as const)
        : ({ kind: 'summary', counts: (counts ??= await operatorCaseCounts(deps.db, now)) } as const);
    try {
      await deps.emailSender.sendOperatorNotice({
        to: row.notify_email,
        locale: resolveLocale(row.notify_lang),
        ...about,
        consoleUrl: deps.operatorConsoleOrigin ?? null,
      });
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  if (sent > 0 || failed > 0) deps.logger?.info({ sent, failed }, 'operator summaries sent');
}
