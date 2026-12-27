// The list of a long page's sections, each a link to its place on the page.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { jumpToSection } from '../lib/jumpToSection';
import { Mark } from './marks';

interface PageSection {
  id: string;
  heading: string;
  number?: string;
}

export function OnThisPage({ sections, className = '' }: { sections: readonly PageSection[]; className?: string }) {
  const { t } = useTranslation();
  const [roomy] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 640px)').matches);
  return (
    <nav aria-label={t('privacyPage.tocLabel')} className={className}>
      <details
        open={roomy}
        className="group border-2 border-border rounded-[4px] bg-surface shadow-[6px_6px_0_var(--color-border)] has-[summary:hover]:border-gold has-[summary:focus-visible]:border-gold"
      >
        <summary className="mark-lift flex items-center gap-2 cursor-pointer list-none px-5 py-3 font-mono text-xs uppercase tracking-wide text-teal">
          <Mark name="chevronDown" className="h-3.5 w-auto shrink-0 group-open:hidden" fill="var(--color-teal)" />
          <Mark name="chevronUp" className="hidden h-3.5 w-auto shrink-0 group-open:block" fill="var(--color-teal)" />
          {t('privacyPage.tocLabel')}
        </summary>
        <ol className="font-display text-[15px] px-5 pb-4 pt-1 sm:columns-2 sm:gap-x-6">
          {sections.map((s) => (
            <li key={s.id} className="mb-2 break-inside-avoid last:mb-0">
              <a href={`#${s.id}`} onClick={(e) => jumpToSection(e, s.id)} className="underline-offset-2 hover:text-teal hover:underline">
                {s.number && <span className="font-mono text-teal text-[13px] mr-2">{s.number}</span>}
                {s.heading}
              </a>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  );
}
