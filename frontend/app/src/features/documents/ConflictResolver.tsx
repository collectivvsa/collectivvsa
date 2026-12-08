// Where a suggestion touches lines the document has changed since, each conflict is shown in place with
// both sides, to keep one or both. It sends nothing itself.
import { useTranslation } from 'react-i18next';
import { renderMarkdown, type DocSegment } from './markdown';

export type Choice = 'both' | 'current' | 'proposed';

export const CONFLICT_CYCLE: Choice[] = ['both', 'current', 'proposed'];

export function nextChoice(choice: Choice): Choice {
  return CONFLICT_CYCLE[(CONFLICT_CYCLE.indexOf(choice) + 1) % CONFLICT_CYCLE.length]!;
}

function kept(seg: Extract<DocSegment, { kind: 'conflict' }>, choice: Choice): string {
  if (choice === 'current') return seg.current;
  if (choice === 'proposed') return seg.proposed;
  return [seg.current, seg.proposed].filter((s) => s.trim().length).join('\n');
}

export function assembleConflicts(
  segments: DocSegment[],
  choices: Record<number, Choice>,
): { body: string; regions: { index: number; start: number; end: number }[] } {
  const pieces: string[] = [];
  const regions: { index: number; start: number; end: number }[] = [];
  let at = 0;
  segments.forEach((seg, i) => {
    if (i > 0) at += 1;
    const text = seg.kind === 'text' ? seg.text : kept(seg, choices[i] ?? 'both');
    if (seg.kind === 'conflict') regions.push({ index: i, start: at, end: at + text.length });
    pieces.push(text);
    at += text.length;
  });
  return { body: pieces.join('\n'), regions };
}

export function ConflictBox({
  segment,
  index,
  choice,
  onChoose,
}: {
  segment: Extract<DocSegment, { kind: 'conflict' }>;
  index: number;
  choice: Choice;
  onChoose: (index: number, choice: Choice) => void;
}) {
  const { t } = useTranslation();
  const label: Record<Choice, string> = {
    both: t('documents.conflictKeepBoth'),
    current: t('documents.conflictKeepCurrent'),
    proposed: t('documents.conflictKeepProposed'),
  };

  return (
    <div data-doc-conflict={index} data-doc-tone="conflict" className="my-2 rounded-md border-2 border-teal/60 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-teal/10 px-2 py-1">
        <span className="text-[11px] text-teal">{t('documents.conflictChooseHint')}</span>
        <span className="flex flex-wrap items-center gap-1">
          {CONFLICT_CYCLE.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onChoose(index, option)}
              aria-pressed={choice === option}
              className={`text-[11px] rounded border px-2 py-0.5 cursor-pointer ${
                choice === option ? 'border-teal bg-teal/20 font-semibold' : 'border-border hover:bg-border/10'
              }`}
            >
              {label[option]}
            </button>
          ))}
        </span>
      </div>
      <div className="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border">
        {(
          [
            ['current', segment.current, t('documents.conflictCurrentLabel')],
            ['proposed', segment.proposed, t('documents.conflictProposedLabel')],
          ] as const
        ).map(([side, text, sideLabel]) => (
          <div
            key={side}
            className={`flex flex-col gap-2 p-2 ${choice !== 'both' && choice !== side ? 'opacity-40' : ''}`}
          >
            <div className="text-[10px] uppercase tracking-wide text-muted">{sideLabel}</div>
            <div className="doc-body">{renderMarkdown(text)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
