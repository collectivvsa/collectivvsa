// A poll's results: the chart, what its numbers mean for the kind of answer, and in a group whose counts
// are split, each option's confirmed part, as the server sends it with the small-number rule already
// applied.
import { tallyAt } from './pollPositions';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { Post } from '../../api/types';
import { getInitiative } from '../../api/initiatives';
import { useAuth } from '../../auth/AuthContext';
import { splitPart } from '../vouch/splitCount';
import { PollChart } from './PollChart';

export function PollResults({ post, initiativeId }: { post: Post; initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const { data: initiative } = useQuery({ queryKey: ['initiative', initiativeId], queryFn: () => getInitiative(initiativeId, authFetch) });
  const options = post.options ?? [];
  const tally = post.tally ?? [];
  const answers = post.pollAnswers ?? 'one';
  const parts = initiative
    ? options.flatMap((option, i) => {
        const entry = tallyAt(tally, i, option);
        const part = entry?.split ? splitPart(t, entry.split, initiative.verificationMethod) : null;
        if (!entry || !part) return [];
        const total = answers === 'score' ? t('pollResult.scoredBy', { count: entry.count }) : String(entry.count);
        return [`${option}: ${total} ${part}`];
      })
    : [];
  return (
    <div>
      <PollChart options={options} tally={tally} answers={answers} />
      {answers === 'several' && <p className="text-muted text-[12px] mt-2">{t('pollResult.severalNote', { count: post.maxChoices ?? options.length })}</p>}
      {answers === 'score' && <p className="text-muted text-[12px] mt-2">{t('pollResult.scoreNote')}</p>}
      {parts.length > 0 && (
        <ul className="list-none p-0 mt-2 space-y-0.5 text-muted text-[12px]" data-testid="poll-confirmed-part">
          {parts.map((line) => (
            <li key={line} className="[overflow-wrap:anywhere]">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
