// The explanation, behind an info mark, of why two people compare words before a key is trusted.
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';

export type CompareWordsKind = 'handOver' | 'memberKey' | 'teamKey';

export function useCompareWordsInfo(kind: CompareWordsKind): { trigger: ReactNode; panel: ReactNode } {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const heading = t('compareInfo.heading');
  const lines =
    kind === 'handOver'
      ? [t('compareInfo.handOver1'), t('compareInfo.handOver2'), t('compareInfo.handOver3'), t('compareInfo.handOver4')]
      : kind === 'memberKey'
        ? [t('compareInfo.memberKey1'), t('compareInfo.memberKey2'), t('compareInfo.memberKey3')]
        : [t('compareInfo.teamKey1'), t('compareInfo.teamKey2'), t('compareInfo.teamKey3')];
  const trigger = (
    <button
      type="button"
      aria-label={heading}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={() => setOpen((o) => !o)}
      className="mark-lift inline-flex align-[-3px] ml-1.5 border-0 bg-transparent p-0 cursor-pointer"
    >
      <Mark name="info" className="h-[18px] w-auto" fill="var(--mark-neutral)" />
    </button>
  );
  const panel = open ? (
    <div id={panelId} role="region" aria-label={heading} className="mt-1 mb-3 rounded-md border border-border/40 bg-bg px-3 py-2 text-[13px] leading-relaxed">
      <div className="font-display font-semibold mb-1">{heading}</div>
      {lines.map((line, i) => (
        <p key={i} className={i < lines.length - 1 ? 'mb-1.5' : ''}>{line}</p>
      ))}
    </div>
  ) : null;
  return { trigger, panel };
}
