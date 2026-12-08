// The count of people who joined, at the top of both dashboards, with the confirmed part where a code
// alone is enough to join. A count only, never who joined. Tapping it opens the tab that lists the
// members.
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { NoteMark } from './noteMarks';
import { useActiveTheme } from '../themes/store';
import type { SplitCount, VerificationMethod } from '../api/types';
import { splitPart } from '../features/vouch/splitCount';

export function joinedWords(
  t: TFunction,
  count: number,
  workforceSize: number | null,
  open?: { method: VerificationMethod; split: SplitCount },
): { count: string; part: string | null } {
  return {
    count: workforceSize
      ? open
        ? t('workforce.joinedOpen', { count, size: workforceSize })
        : t('workforce.joined', { count, size: workforceSize })
      : open
        ? t('counts.peopleJoined', { count })
        : t('initiative.joinedCount', { count }),
    part: open ? splitPart(t, open.split, open.method) : null,
  };
}

export function JoinedCount({
  count,
  onClick,
  open,
  workforceSize = null,
}: {
  count: number;
  workforceSize?: number | null;
  onClick?: () => void;
  open?: { method: VerificationMethod; split: SplitCount };
}) {
  const { t } = useTranslation();
  const { joinedMark } = useActiveTheme();
  const mark = (
    <span className="pointer-events-none absolute top-1/2 z-10 -translate-y-1/2" style={{ left: joinedMark.left }}>
      <NoteMark
        name="groupHat"
        fill="var(--mark-neutral)"
        secondaryFill="var(--color-gold)"
        shadow="var(--mark-shadow)"
        size={joinedMark.size}
      />
    </span>
  );
  const box =
    'rounded-sm border-2 border-border bg-surface pl-12 pr-3.5 py-1.5 shadow-[2px_2px_0_var(--color-border)]';
  const words = joinedWords(t, count, workforceSize, open);
  const label = (
    <span className="text-[15px] font-semibold">
      {words.count}
      {words.part && <span className="font-normal text-muted"> {words.part}</span>}
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={t('organizerDashboard.viewParticipants')}
        className="group relative mb-2 inline-flex cursor-pointer border-0 bg-transparent p-0 text-left"
      >
        {mark}
        <span className={`${box} transition-colors group-hover:border-gold`}>{label}</span>
      </button>
    );
  }
  return (
    <div className="relative mb-2 inline-flex">
      {mark}
      <span className={box}>{label}</span>
    </div>
  );
}
