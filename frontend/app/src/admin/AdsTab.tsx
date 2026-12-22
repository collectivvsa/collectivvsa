// An operator console tab for ad counts and hand-entered ad revenue per day, not shown in the console. The
// counts are totals over a window of days, linked to no group or member.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, TextInput } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { fetchAdsMetrics, setAdsRevenue } from '../api/ads';
import { useAdminAuth } from './AdminAuthContext';
import { formatNumber } from '../i18n/dates';
import { COUNTRY } from '../countries';

const REFETCH_MS = 30_000;

function money(cents: number): string {
  return formatNumber(cents / 100, { style: 'currency', currency: COUNTRY.currency });
}
function ratePct(n: number, d: number): string {
  return d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—';
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="border-2 border-border rounded-md bg-bg px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className="font-display font-bold text-[20px]">{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

export function AdsTab() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['admin', 'ads'],
    queryFn: () => fetchAdsMetrics(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const [day, setDay] = useState('');
  const [dollars, setDollars] = useState('');
  const [impressions, setImpressions] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const save = useMutation({
    mutationFn: () => {
      const cents = Math.round(Number(dollars) * 100);
      if (!day || !Number.isFinite(cents) || cents < 0) throw new Error('invalid');
      const imp = impressions.trim() ? Math.round(Number(impressions)) : null;
      return setAdsRevenue(adminFetch, {
        day,
        revenueCents: cents,
        impressions: imp !== null && Number.isFinite(imp) && imp >= 0 ? imp : null,
        note: note.trim() || null,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'ads'] });
      setDollars('');
      setImpressions('');
      setNote('');
      setError('');
    },
    onError: (e) =>
      setError(e instanceof ApiError ? describeError(t, e, 'admin.dashboard.error') : t('adminAds.saveError')),
  });

  const m = query.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('adminAds.aggregateNote')}
      </div>

      {query.isError && (
        <p role="alert" className="text-danger-fg text-sm">
          {t('admin.dashboard.error', { code: query.error instanceof ApiError ? query.error.code : 'unknown' })}
        </p>
      )}

      {m && (
        <>
          <Card>
            <h2 className="font-display text-lg font-semibold mb-1">{t('adminAds.funnelHeading')}</h2>
            <p className="text-muted text-[13px] mb-3">{t('adminAds.windowLabel', { days: m.days })}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Stat label={t('adminAds.warningShown')} value={formatNumber(m.funnel.warningShown)} />
              <Stat
                label={t('adminAds.consented')}
                value={formatNumber(m.funnel.consented)}
                sub={t('adminAds.consentRate', { pct: ratePct(m.funnel.consented, m.funnel.warningShown) })}
              />
              <Stat label={t('adminAds.declined')} value={formatNumber(m.funnel.declined)} />
              <Stat label={t('adminAds.adSessions')} value={formatNumber(m.funnel.adSession)} />
            </div>
          </Card>

          <Card>
            <h2 className="font-display text-lg font-semibold mb-1">{t('adminAds.revenueHeading')}</h2>
            <p className="text-muted text-[13px] mb-3">{t('adminAds.windowLabel', { days: m.days })}</p>
            <div className="grid grid-cols-2 gap-3 mb-4">
              <Stat label={t('adminAds.revenueTotal')} value={money(m.revenueTotalCents)} />
              <Stat
                label={t('adminAds.blended')}
                value={
                  m.funnel.warningShown > 0
                    ? money(Math.round(m.revenueTotalCents / (m.funnel.warningShown / 1000)))
                    : '—'
                }
              />
            </div>

            {m.revenue.length === 0 ? (
              <p className="text-muted text-sm mb-4">{t('adminAds.noRevenue')}</p>
            ) : (
              <div className="overflow-x-auto mb-4">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-1 pr-3">{t('adminAds.colDay')}</th>
                      <th className="py-1 pr-3">{t('adminAds.colRevenue')}</th>
                      <th className="py-1 pr-3">{t('adminAds.colImpressions')}</th>
                      <th className="py-1">{t('adminAds.colNote')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.revenue.map((r) => (
                      <tr key={r.day} className="border-t border-border/50">
                        <td className="py-1 pr-3 font-mono">{r.day}</td>
                        <td className="py-1 pr-3">{money(r.revenueCents)}</td>
                        <td className="py-1 pr-3">
                          {r.impressions === null ? '—' : formatNumber(r.impressions)}
                        </td>
                        <td className="py-1 text-muted">{r.note ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3 className="font-display font-semibold text-[15px] mb-2">{t('adminAds.formHeading')}</h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('adminAds.dayLabel')} htmlFor="ads-day">
                <TextInput id="ads-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              </Field>
              <Field label={t('adminAds.dollarsLabel')} htmlFor="ads-dollars">
                <TextInput
                  id="ads-dollars"
                  type="number"
                  min="0"
                  step="0.01"
                  value={dollars}
                  onChange={(e) => setDollars(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
              <Field label={t('adminAds.impressionsLabel')} htmlFor="ads-impressions">
                <TextInput
                  id="ads-impressions"
                  type="number"
                  min="0"
                  step="1"
                  value={impressions}
                  onChange={(e) => setImpressions(e.target.value)}
                  placeholder="—"
                />
              </Field>
              <Field label={t('adminAds.noteLabel')} htmlFor="ads-note">
                <TextInput id="ads-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
            </div>
            {error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 my-3 text-sm">
                {error}
              </div>
            )}
            <div className="mt-3">
              <Button onClick={() => day && dollars && save.mutate()} disabled={save.isPending || !day || !dollars}>
                {save.isPending ? t('adminAds.savingCta') : t('adminAds.saveCta')}
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
