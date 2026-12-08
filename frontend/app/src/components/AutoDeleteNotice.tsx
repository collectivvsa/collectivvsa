// Shows how many days are left before the group is closed for inactivity, from the date the server sends,
// or that the countdown is paused while an event is scheduled.
import { useTranslation } from 'react-i18next';
import { NoteMark } from './noteMarks';
import { EMBLEM_COLOR_HEX } from './emblems';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function AutoDeleteNotice({
  autoDeleteAt,
  autoDeleteDays,
  className = '',
}: {
  autoDeleteAt: string | null;
  autoDeleteDays: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const daysLeft =
    autoDeleteAt != null ? Math.max(0, Math.ceil((new Date(autoDeleteAt).getTime() - Date.now()) / MS_PER_DAY)) : null;
  const urgent = daysLeft !== null && daysLeft < 3;

  return (
    <div
      tabIndex={0}
      className={`group relative inline-flex items-center text-[13px] font-medium ${className}`}
    >
      <span className="pointer-events-none absolute left-[4.5px] top-1/2 z-10 -translate-y-1/2">
        <NoteMark
          name="hourglass"
          fill={urgent ? EMBLEM_COLOR_HEX.scarlet : 'var(--mark-neutral)'}
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          size={42}
        />
      </span>
      <span
        className={`ml-[25px] inline-flex min-h-7 items-center rounded-md border py-1 pl-4 pr-3 ${
          urgent ? 'border-red/70 bg-red/10 text-red' : 'border-border text-text'
        }`}
      >
        {daysLeft !== null ? t('autoDelete.countdown', { count: daysLeft }) : t('autoDelete.pausedByEvent')}
      </span>

      <span className="pointer-events-none absolute right-0 top-full z-30 mt-1.5 w-64 rounded-md border-2 border-border bg-surface p-2.5 text-[12px] font-normal leading-snug text-text opacity-0 shadow-[3px_3px_0_var(--color-border)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
        {t('autoDelete.explainer', { days: autoDeleteDays })}
      </span>
    </div>
  );
}
