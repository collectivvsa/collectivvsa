// The poll composer's choice of how members answer: one option, several up to a limit, or a score from 1
// to 5 for each option. It sends nothing itself.
import { useTranslation } from 'react-i18next';
import type { PollAnswers } from '../../api/types';

export function PollAnswersField({
  idPrefix,
  answers,
  maxChoices,
  optionCount,
  onChange,
  legendClassName = '',
}: {
  idPrefix: string;
  answers: PollAnswers;
  maxChoices: number;
  optionCount: number;
  onChange: (next: { answers: PollAnswers; maxChoices: number }) => void;
  legendClassName?: string;
}) {
  const { t } = useTranslation();
  const top = Math.max(2, optionCount);
  const limits = Array.from({ length: top - 1 }, (_, i) => i + 2);
  const choices: Array<[PollAnswers, string]> = [
    ['one', t('organizerPolls.answersOne')],
    ['several', t('organizerPolls.answersSeveral')],
    ['score', t('organizerPolls.answersScore')],
  ];
  return (
    <fieldset className="mb-4 border-0 p-0" data-testid="poll-answers">
      <legend className={`font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5 ${legendClassName}`}>
        {t('organizerPolls.answersLabel')}
      </legend>
      <div className="space-y-1.5 pl-4.5">
        {choices.map(([value, label]) => (
          <label key={value} className="flex items-start gap-2 text-[13px]">
            <input
              type="radio"
              name={`${idPrefix}-answers`}
              className="mt-0.5 shrink-0"
              checked={answers === value}
              onChange={() => onChange({ answers: value, maxChoices: value === 'several' ? Math.min(Math.max(maxChoices, 2), top) : maxChoices })}
            />
            <span>{label}</span>
          </label>
        ))}
        {answers === 'several' && (
          <label className="flex items-center gap-2 text-[13px] pl-6">
            <span>{t('organizerPolls.maxChoicesLabel')}</span>
            <select
              id={`${idPrefix}-max-choices`}
              value={Math.min(maxChoices, top)}
              onChange={(e) => onChange({ answers, maxChoices: Number(e.target.value) })}
              className="bg-surface text-text border border-border rounded-md px-2 py-1 text-[13px]"
            >
              {limits.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </fieldset>
  );
}
