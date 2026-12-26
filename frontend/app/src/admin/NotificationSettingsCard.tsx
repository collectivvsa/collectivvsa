// The signed-in account's own notification emails: the address, and a daily summary at an hour in its time zone. An
// operator can also have an email for each Contact conversation that starts waiting and each newly reported post, and a labor
// organizer for each conversation with them that starts waiting.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, TextInput } from '../components/ui';
import { ConfirmEmailField, emailConfirmed } from '../components/ui/ConfirmEmail';
import { ApiError } from '../api/client';
import { getNotificationSettings, saveNotificationSettings, type OperatorNotificationSettings } from '../api/admin';
import { getLanguage } from '../i18n/language';
import { useAdminAuth } from './AdminAuthContext';

const KEY = ['admin', 'notification-settings'] as const;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function timeZones(chosen: string): string[] {
  const known = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([chosen, 'UTC', ...known])];
}

const ERRORS: Record<string, string> = {
  notify_email_required: 'operatorNotify.errorEmailRequired',
  invalid_email: 'operatorNotify.errorEmail',
  invalid_time_zone: 'operatorNotify.errorTimeZone',
};

export function NotificationSettingsCard({ account = 'operator' }: { account?: 'operator' | 'professional' }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const stored = useQuery({ queryKey: KEY, queryFn: () => getNotificationSettings(adminFetch), retry: false });
  const [draft, setDraft] = useState<Partial<OperatorNotificationSettings> & { summaryOn?: boolean }>({});
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState('');

  const base = stored.data;
  const notifyEmail = draft.notifyEmail !== undefined ? draft.notifyEmail : (base?.notifyEmail ?? null);
  const notifyContactUs = draft.notifyContactUs ?? base?.notifyContactUs ?? false;
  const notifyReports = draft.notifyReports ?? base?.notifyReports ?? false;
  const summaryOn = draft.summaryOn ?? (base?.summaryHour != null);
  const summaryHour = draft.summaryHour ?? base?.summaryHour ?? 8;
  const summaryTimeZone = draft.summaryTimeZone ?? base?.summaryTimeZone ?? browserTimeZone();
  const emailChanged = draft.notifyEmail != null && draft.notifyEmail.trim().toLowerCase() !== (base?.notifyEmail ?? '').toLowerCase();
  const confirmed = !emailChanged || emailConfirmed(notifyEmail ?? '', confirm);
  const change = (next: Partial<OperatorNotificationSettings> & { summaryOn?: boolean }) => {
    setDraft((d) => ({ ...d, ...next }));
    setSaved(false);
  };

  const save = useMutation({
    mutationFn: () =>
      saveNotificationSettings(adminFetch, {
        notifyEmail: notifyEmail?.trim() ? notifyEmail.trim() : null,
        notifyContactUs,
        notifyReports,
        summaryHour: summaryOn ? summaryHour : null,
        summaryTimeZone: summaryOn ? summaryTimeZone : null,
        language: getLanguage(),
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(KEY, settings);
      setDraft({});
      setConfirm('');
      setSaved(true);
    },
  });
  const errorKey = save.error instanceof ApiError ? ERRORS[save.error.code] : undefined;

  return (
    <Card>
      <h2 className="font-display text-lg font-semibold mb-1">{t('operatorNotify.heading')}</h2>
      <p className="text-muted text-[13px] mb-3">{t('operatorNotify.intro')}</p>
      <div className="flex flex-col gap-3">
        <Field label={t('operatorNotify.emailLabel')} htmlFor="operator-notify-email">
          <TextInput
            id="operator-notify-email"
            type="email"
            value={notifyEmail ?? ''}
            onChange={(e) => change({ notifyEmail: e.target.value })}
            maxLength={254}
            placeholder={t('operatorNotify.emailPlaceholder')}
          />
        </Field>
        {emailChanged && <ConfirmEmailField id="operator-notify-email-confirm" value={confirm} onChange={setConfirm} email={notifyEmail ?? ''} />}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={notifyContactUs} onChange={(e) => change({ notifyContactUs: e.target.checked })} />
          <span>{account === 'professional' ? t('professionalConsole.notifyWaiting') : t('operatorNotify.contactUs')}</span>
        </label>
        {account === 'operator' && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={notifyReports} onChange={(e) => change({ notifyReports: e.target.checked })} />
            <span>{t('operatorNotify.reports')}</span>
          </label>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={summaryOn} onChange={(e) => change({ summaryOn: e.target.checked })} />
          <span>{account === 'professional' ? t('professionalConsole.notifySummary') : t('operatorNotify.summary')}</span>
        </label>
        {summaryOn && (
          <div className="flex flex-wrap items-end gap-3 pl-6">
            <Field label={t('operatorNotify.summaryHourLabel')} htmlFor="operator-notify-hour">
              <select
                id="operator-notify-hour"
                value={summaryHour}
                onChange={(e) => change({ summaryHour: Number(e.target.value) })}
                className="font-body bg-bg border border-border text-text px-3 py-2 rounded-md text-[15px]"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('operatorNotify.timeZoneLabel')} htmlFor="operator-notify-zone">
              <select
                id="operator-notify-zone"
                value={summaryTimeZone}
                onChange={(e) => change({ summaryTimeZone: e.target.value })}
                className="font-body bg-bg border border-border text-text px-3 py-2 rounded-md text-[15px] max-w-full"
              >
                {timeZones(summaryTimeZone).map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !stored.isSuccess || !confirmed}>
            {save.isPending ? t('operatorNotify.saving') : t('operatorNotify.save')}
          </Button>
          {saved && <span className="text-muted text-sm">{t('operatorNotify.saved')}</span>}
          {save.isError && <span role="alert" className="text-danger-fg text-sm">{t(errorKey ?? 'operatorNotify.error')}</span>}
        </div>
      </div>
    </Card>
  );
}
