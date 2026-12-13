// The paper page a document is shown on, shared by the reader and the editor, and a finished page's
// ornaments.
import type { BookPageProps, PaperSheetProps } from '../../art';
import { PAGE_META_CLASS, PAGE_TITLE_CLASS, PAPER_MAX_WIDTH } from '../../../features/documents/pageClasses';

export function PaperSheet({ children, innerClassName = '', role, ariaLabel }: PaperSheetProps) {
  return (
    <div
      data-doc-page=""
      className={`relative mx-auto w-full ${PAPER_MAX_WIDTH} border-2 border-border`}
      style={{ background: 'var(--nb-paper)', boxShadow: '8px 8px 0 var(--color-border)' }}
    >
      <svg
        className="pointer-events-none absolute overflow-visible"
        style={{ inset: '10px', width: 'calc(100% - 20px)', height: 'calc(100% - 20px)' }}
        viewBox="0 0 400 600"
        preserveAspectRatio="none"
        aria-hidden
      >
        <path d="M5,4 L395,3 L396,597 L4,596 Z" transform="translate(1,1)" fill="none" stroke="var(--color-border)" strokeWidth={1.1} opacity={0.3} strokeLinejoin="round" />
        <path d="M4,3 L396,4 L395,596 L5,597 Z" fill="none" stroke="var(--color-border)" strokeWidth={1.6} strokeLinejoin="round" />
      </svg>

      <div className={`relative flex flex-col px-7 py-9 sm:px-11 sm:py-11 ${innerClassName}`} role={role} aria-label={ariaLabel}>
        {children}
      </div>
    </div>
  );
}

export function PageDivider() {
  return (
    <svg className="mx-auto mb-6 block" width={90} height={14} viewBox="0 0 90 14" aria-hidden>
      <path d="M2,7 L34,7" fill="none" stroke="var(--color-border)" strokeWidth={1.6} strokeLinecap="round" />
      <circle cx={45} cy={7} r={2.6} fill="var(--color-border)" />
      <path d="M56,7 L88,7" fill="none" stroke="var(--color-border)" strokeWidth={1.6} strokeLinecap="round" />
    </svg>
  );
}

export function BookPage({ title, meta, children }: BookPageProps) {
  return (
    <PaperSheet>
      {meta && <div className={PAGE_META_CLASS}>{meta}</div>}
      <h2 className={PAGE_TITLE_CLASS}>{title}</h2>
      <PageDivider />

      <div className="font-serif text-[15px] leading-[1.75] text-text [overflow-wrap:anywhere] sm:text-[16px] [&_h1]:font-serif [&_h2]:font-serif [&_h3]:font-serif [&_p]:mb-4 [&_p]:text-justify">
        {children}
      </div>

      <div className="mt-8 flex items-center justify-center gap-2.5" aria-hidden>
        <svg width={26} height={6} viewBox="0 0 26 6">
          <path d="M1,3 L25,3" fill="none" stroke="var(--color-muted)" strokeWidth={1.2} strokeLinecap="round" />
        </svg>
        <span className="h-1.5 w-1.5 rotate-45 bg-border" />
        <svg width={26} height={6} viewBox="0 0 26 6">
          <path d="M1,3 L25,3" fill="none" stroke="var(--color-muted)" strokeWidth={1.2} strokeLinecap="round" />
        </svg>
      </div>
    </PaperSheet>
  );
}
