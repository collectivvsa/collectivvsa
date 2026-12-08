// An open poll's answer controls: one answer, several up to a limit, or a score for each option. Each tap
// sends the member's whole answer by option position, never the options' words.
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import type { PollAnswer } from '../../api/posts';
import { Mark } from '../../components/marks';
import { myAnswerIndex, myChoiceIndexes } from './pollPositions';

export function respondedCount(post: Post): number {
  return post.responded ?? (post.tally ?? []).reduce((sum, entry) => sum + entry.count, 0);
}

const OPTION_BUTTON = 'mark-lift font-body text-sm px-4 py-2.5 rounded-md border cursor-pointer flex items-center gap-1';
const CHOSEN = 'border-gold bg-gold/15 text-gold';
const UNCHOSEN = 'border-border text-text';

export function PollAnswerControls({ post, pending, onAnswer }: { post: Post; pending: boolean; onAnswer: (answer: PollAnswer) => void }) {
  const { t } = useTranslation();
  const options = post.options ?? [];
  const answers = post.pollAnswers ?? 'one';

  if (answers === 'several') {
    const max = post.maxChoices ?? options.length;
    const chosen = myChoiceIndexes(post);
    const toggle = (i: number) => {
      const next = new Set(chosen);
      if (next.has(i)) {
        if (next.size === 1) return;
        next.delete(i);
      } else {
        next.add(i);
      }
      onAnswer({ optionIndexes: options.map((_, j) => j).filter((j) => next.has(j)) });
    };
    return (
      <div>
        <p className="text-muted text-[12px] mb-2">{t('pollVote.chooseUpTo', { count: max })}</p>
        <div className="flex flex-wrap gap-2">
          {options.map((option, i) => {
            const mine = chosen.has(i);
            return (
              <button
                key={i}
                type="button"
                aria-pressed={mine}
                disabled={pending || (!mine && chosen.size >= max)}
                onClick={() => toggle(i)}
                className={`${OPTION_BUTTON} disabled:opacity-50 disabled:cursor-default ${mine ? CHOSEN : UNCHOSEN}`}
              >
                {mine && <Mark name="check" className="h-4 w-auto shrink-0" />}
                {option}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (answers === 'score') {
    const scores = options.map((_, i) => post.myScores?.[i] ?? 0);
    const give = (i: number, score: number) => {
      const next = scores.slice();
      next[i] = scores[i] === score ? 0 : score;
      if (next.every((s) => s === 0)) return;
      onAnswer({ scores: next });
    };
    return (
      <div>
        <p className="text-muted text-[12px] mb-2">{t('pollVote.scoreHint')}</p>
        <div className="space-y-2">
          {options.map((option, i) => (
            <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">{option}</span>
              <div role="group" aria-label={option} className="flex gap-1">
                {[1, 2, 3, 4, 5].map((score) => {
                  const mine = scores[i] === score;
                  return (
                    <button
                      key={score}
                      type="button"
                      aria-pressed={mine}
                      aria-label={t('pollVote.scoreAria', { option, score })}
                      disabled={pending}
                      onClick={() => give(i, score)}
                      className={`mark-lift font-body text-sm w-9 h-9 rounded-md border cursor-pointer tabular-nums ${mine ? CHOSEN : UNCHOSEN}`}
                    >
                      {score}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const myIndex = myAnswerIndex(post);
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option, i) => {
        const mine = myIndex === i;
        return (
          <button
            key={i}
            type="button"
            disabled={pending}
            onClick={() => onAnswer({ optionIndex: i })}
            className={`${OPTION_BUTTON} ${mine ? CHOSEN : UNCHOSEN}`}
          >
            {mine && <Mark name="check" className="h-4 w-auto shrink-0" />}
            {option}
          </button>
        );
      })}
    </div>
  );
}

export function withOwnAnswer(post: Post, answer: PollAnswer): Post {
  const options = post.options ?? [];
  if ('optionIndexes' in answer) {
    return { ...post, myChoiceIndexes: answer.optionIndexes, myChoices: answer.optionIndexes.map((i) => options[i]).filter((o): o is string => o !== undefined) };
  }
  if ('optionIndex' in answer) return { ...post, myResponseIndex: answer.optionIndex, myResponse: options[answer.optionIndex] ?? null };
  if ('optionValues' in answer) return { ...post, myChoices: answer.optionValues, myChoiceIndexes: null };
  if ('scores' in answer) return { ...post, myScores: answer.scores };
  return { ...post, myResponse: answer.optionValue, myResponseIndex: null };
}
