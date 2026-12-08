// A strike vote's lines on its poll: its threshold and, once results are in, whether the first option
// reached it among the votes cast, worked out here from the counts the server sends.
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';

export function StrikeVoteLines({ post, tally }: { post: Post; tally: number[] | null }) {
  const { t } = useTranslation();
  if (post.threshold == null) return null;
  const votes = tally ? tally.reduce((a, b) => a + b, 0) : 0;
  const yes = tally ? (tally[0] ?? 0) : 0;
  const pct = votes > 0 ? Math.round((yes / votes) * 100) : 0;
  const reached = votes > 0 && (yes / votes) * 100 >= post.threshold;
  return (
    <div className="mt-1 text-[12px]" data-testid="strike-vote">
      <p className="font-semibold">
        {t('pollResult.strikeVoteBadge')}
        {!tally && <span className="font-normal text-muted"> · {t('pollResult.thresholdOpen', { threshold: post.threshold })}</span>}
      </p>
      {tally && (
        <p>
          {t(reached ? 'pollResult.thresholdReached' : 'pollResult.thresholdNotReached', {
            yes,
            votes,
            pct,
            threshold: post.threshold,
          })}
        </p>
      )}
      <p className="text-muted text-[11px]">{t('organizerPolls.strikeVoteNotice')}</p>
    </div>
  );
}
