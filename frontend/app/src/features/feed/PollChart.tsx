// A poll's results as a chart drawn from the tally the server sends: a count per option, or for a score
// poll the average score out of 5. No one is named.
import { tallyAt } from './pollPositions';
import { useTranslation } from 'react-i18next';
import type { PollAnswers, PollTallyEntry } from '../../api/types';
import { Tip } from '../../components/ui/Tip';
import { formatNumber } from '../../i18n/dates';

export function PollChart({ options, tally, answers = 'one' }: { options: string[]; tally: PollTallyEntry[]; answers?: PollAnswers }) {
  const { t } = useTranslation();
  const entries = options.map((option, i) => tallyAt(tally, i, option));
  const counts = entries.map((entry) => entry?.count ?? 0);
  const score = answers === 'score';
  const averages = entries.map((entry) => average(entry?.scores));
  const max = score ? 5 : Math.max(1, ...counts);
  const heights = score ? averages.map((a) => a ?? 0) : counts;
  const above = (i: number) =>
    score ? (averages[i] === null ? '' : formatNumber(averages[i]!, { minimumFractionDigits: 1, maximumFractionDigits: 1 })) : String(counts[i]);
  const lines = (i: number) =>
    score
      ? [
          t('pollResult.scoredBy', { count: counts[i] }),
          ...[5, 4, 3, 2, 1].map((s) => t('pollResult.scoreLine', { score: s, count: entries[i]?.scores?.[s - 1] ?? 0 })),
        ]
      : [];

  return (
    <div>
      <div className="flex items-end gap-2 h-28" role="img" aria-label={t('pollChart.ariaLabel')}>
        {options.map((_, i) => (
          <div key={i} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
            <div className="text-[11px] text-muted mb-1 tabular-nums">{above(i)}</div>
            <div
              className="w-full bg-gold rounded-t min-h-[2px]"
              style={{ height: `${(heights[i]! / max) * 100}%` }}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-1 border-t border-border pt-1.5">
        {options.map((option, i) => (
          <div key={i} className="flex-1 min-w-0">
            <Tip
              triggerLabel={option}
              heading={option}
              lines={lines(i)}
              wrapClassName="block w-full"
              triggerClassName="block w-full cursor-help border-0 bg-transparent p-0 text-center"
              trigger={
                <span className="text-[11px] text-muted line-clamp-3 [overflow-wrap:anywhere]">{option}</span>
              }
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function average(scores: number[] | undefined): number | null {
  if (!scores) return null;
  let people = 0;
  let sum = 0;
  scores.forEach((count, i) => {
    people += count;
    sum += count * (i + 1);
  });
  return people === 0 ? null : sum / people;
}
