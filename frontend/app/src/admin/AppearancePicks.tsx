// A dialog in the operator console showing how often each avatar and emblem has been picked. Each count
// names a drawing only, with no member, group or time, and is fetched only while the dialog is open.
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Dialog } from '../components/ui';
import { Avatar, AVATAR_ANIMALS, AVATAR_COLORS, AVATAR_OCCUPATIONS, DEFAULT_AVATAR } from '../components/avatars';
import {
  DEFAULT_EMBLEM,
  DEFAULT_EMBLEM_COLOR,
  Emblem,
  EMBLEM_COLORS,
  formatEmblem,
  ORGANIZER_EMBLEMS,
} from '../components/emblems';
import { fetchAppearanceCounts } from '../api/admin';
import { ApiError } from '../api/client';
import { useAdminAuth } from './AdminAuthContext';
import { formatNumber, formatTime } from '../i18n/dates';

const ALL_AVATARS: string[] = AVATAR_ANIMALS.flatMap((animal) =>
  AVATAR_OCCUPATIONS.flatMap((occupation) => AVATAR_COLORS.map((color) => `${animal}-${occupation}-${color}`)),
);
const ALL_EMBLEMS: string[] = ORGANIZER_EMBLEMS.flatMap((shape) =>
  EMBLEM_COLORS.map((color) => formatEmblem(shape, color)),
);

function ranked(counts: Record<string, number>, catalogue: string[]): [string, number][] {
  const seen = new Set(catalogue);
  const rows: [string, number][] = catalogue.map((key) => [key, counts[key] ?? 0]);
  for (const [key, picks] of Object.entries(counts)) if (!seen.has(key)) rows.push([key, picks]);
  return rows.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
}

function Section({
  title,
  note,
  entries,
  render,
  emptyLabel,
  defaultKey,
}: {
  title: string;
  note: string;
  entries: [string, number][];
  render: (key: string) => React.ReactNode;
  emptyLabel: string;
  defaultKey: string;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted mb-1">{title}</h3>
      <p className="text-[11px] text-muted leading-snug mb-2">{note}</p>
      {entries.length === 0 ? (
        <p className="text-muted text-sm">{emptyLabel}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {entries.map(([key, picks]) => (
            <li
              key={key}
              className={`flex flex-col items-center gap-0.5 border-2 border-border rounded-sm px-2 py-1.5 w-[64px] ${
                key === defaultKey ? 'bg-gold/15' : 'bg-bg'
              }`}
            >
              {render(key)}
              <span
                className={`font-mono text-xs leading-none ${picks === 0 ? 'text-muted' : 'font-bold'}`}
              >
                {formatNumber(picks)}
              </span>
              {key === defaultKey && (
                <span className="font-mono text-[9px] uppercase tracking-wide text-gold leading-none">
                  {t('admin.appearance.defaultTag')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AppearancePicks({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();

  const picks = useQuery({
    queryKey: ['admin', 'appearance-picks'],
    queryFn: () => fetchAppearanceCounts(adminFetch),
    enabled: open,
    retry: false,
  });

  const avatars = ranked(picks.data?.avatar ?? {}, ALL_AVATARS);
  const emblems = ranked(picks.data?.emblem ?? {}, ALL_EMBLEMS);

  return (
    <Dialog open={open} onClose={onClose} maxWidthClass="max-w-2xl" dismissOnBackdrop>
      <h2 className="font-display text-lg font-semibold mb-1">{t('admin.appearance.heading')}</h2>
      <p className="text-muted text-xs leading-snug mb-2">{t('admin.appearance.privacyNote')}</p>
      <p className="text-muted text-xs leading-snug mb-4">{t('admin.appearance.defaultsNote')}</p>

      {picks.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
      {picks.isError && (
        <p role="alert" className="text-danger-fg text-sm">
          {t('admin.dashboard.error', {
            code: picks.error instanceof ApiError ? picks.error.code : 'unknown',
          })}
        </p>
      )}

      {picks.data && (
        <div className="flex flex-col gap-5">
          <p className="text-muted text-[11px] -mb-2">
            {t('admin.appearance.asOf', { time: formatTime(picks.data.asOf) })}
          </p>

          <Section
            title={t('admin.appearance.avatarsTitle')}
            note={t('admin.appearance.coverage', {
              chosen: formatNumber(avatars.filter(([, n]) => n > 0).length),
              total: formatNumber(avatars.length),
            })}
            entries={avatars}
            emptyLabel={t('admin.appearance.none')}
            defaultKey={DEFAULT_AVATAR}
            render={(key) => <Avatar avatarKey={key} size={36} loading="lazy" />}
          />

          <Section
            title={t('admin.appearance.emblemsTitle')}
            note={t('admin.appearance.coverage', {
              chosen: formatNumber(emblems.filter(([, n]) => n > 0).length),
              total: formatNumber(emblems.length),
            })}
            entries={emblems}
            emptyLabel={t('admin.appearance.none')}
            defaultKey={formatEmblem(DEFAULT_EMBLEM, DEFAULT_EMBLEM_COLOR)}
            render={(key) => <Emblem emblem={key} size={30} />}
          />
        </div>
      )}

      <div className="flex justify-end mt-5">
        <Button variant="secondary" onClick={onClose}>
          {t('admin.appearance.close')}
        </Button>
      </div>
    </Dialog>
  );
}
