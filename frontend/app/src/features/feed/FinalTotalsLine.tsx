// The final counts on the post recording how a strike, meeting or structure test ended, as the server
// sends them: totals per event and per shift, with no names.
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import { formatDateTime, formatTime } from '../../i18n/dates';

export function FinalTotalsLine({ post }: { post: Post }) {
  const { t } = useTranslation();
  const totals = post.finalTotals;
  if (!totals) return null;
  const text = totals.tookPart != null
    ? t('finalTotals.test', { committed: totals.committed, tookPart: totals.tookPart })
    : post.meetingEvent
    ? t('finalTotals.meeting', { count: totals.committed })
    : totals.checkedIn != null
      ? t('finalTotals.strike', { committed: totals.committed, checkedIn: totals.checkedIn })
      : t('finalTotals.strikeNoCheckin', { committed: totals.committed });
  const shifts = totals.shifts ?? [];
  return (
    <>
      <p className="mt-1 text-[12px] font-semibold" data-testid="final-totals">
        {text}
      </p>
      {shifts.length > 0 && (
        <p className="text-[12px]" data-testid="final-shift-totals">
          {t('shifts.finalTotals', {
            list: shifts
              .map((s) =>
                t('shifts.finalItem', {
                  when: t('shifts.when', { start: formatDateTime(s.startsAt), end: formatTime(s.endsAt, { hour: 'numeric', minute: '2-digit' }) }),
                  count: t('shifts.count', { count: s.signedUp }),
                }),
              )
              .join(' · '),
          })}
        </p>
      )}
    </>
  );
}
