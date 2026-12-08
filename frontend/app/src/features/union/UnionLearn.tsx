// The Union tab's reading library: short explanations, each with a link to an outside source, the same for
// every member. A link opens in a new tab without sending this page's address.
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { COUNTRY } from '../../countries';

const ENTRIES = COUNTRY.union.learn;

export function UnionLearn() {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('unionLearn.heading')}</h3>
          <p className="text-muted text-xs mb-4">{t('unionLearn.intro')}</p>
        </div>
        <NoteMark
          name="blackboard"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-on-gold)"
          tertiaryFill="var(--color-gold)"
          detail="var(--mark-chalk)"
          shadow="var(--mark-shadow)"
          {...cardMark('blackboard')}
        />
      </div>
      <div className="flex flex-col gap-2">
        {ENTRIES.map((e) => (
          <details
            key={e.key}
            className="group border border-border rounded-md bg-surface transition-colors has-[summary:hover]:border-gold has-[summary:focus-visible]:border-gold"
          >
            <summary className="mark-lift flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                <Mark name="chevronRight" className="h-5 w-auto group-open:hidden" fill="var(--mark-quiet)" />
                <Mark name="chevronDown" className="hidden h-3.5 w-auto group-open:block" fill="var(--mark-quiet)" />
              </span>
              {t(`unionLearn.${e.key}.title`)}
            </summary>
            <div className="px-3 pb-3 pt-1 text-[13px] text-muted leading-relaxed whitespace-pre-line">
              {t(`unionLearn.${e.key}.body`)}
              <a
                href={e.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mark-lift mt-2 inline-flex items-center gap-1 text-teal hover:underline"
              >
                {t('unionLearn.learnMore')}
                <Mark name="share" className="h-4 w-auto shrink-0" />
              </a>
            </div>
          </details>
        ))}
      </div>
      <p className="text-muted text-[11px] mt-4 leading-snug">{t('unionLearn.disclaimer')}</p>
    </Card>
  );
}
