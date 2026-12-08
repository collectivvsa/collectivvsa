// The plain theme's list of group documents and the sheet a document is shown on.
import type { BookPageProps, BookshelfProps, PaperSheetProps } from '../../art';
import { PAGE_META_CLASS, PAGE_TITLE_CLASS, PAPER_MAX_WIDTH } from '../../../features/documents/pageClasses';
import { LINE_ART } from '../icons';
import { LineIcon } from '../LineMark';

export function PlainBookshelf({ documents, onOpen, onCreate, addLabel, verifiedCheck }: BookshelfProps) {
  return (
    <div className="flex flex-col gap-2">
      {documents.length > 0 && (
        <ul className="m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface p-0">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-2 pr-3">
              <button
                type="button"
                onClick={() => onOpen(doc.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 bg-transparent px-4 py-3 text-left text-sm text-text hover:text-gold"
              >
                <LineIcon node={LINE_ART.book} className="h-4 w-4 shrink-0 text-muted" />
                <span className="min-w-0 truncate">{doc.title}</span>
              </button>
              {doc.verifiedOnly && <span className="relative block h-5 w-5 shrink-0">{verifiedCheck(20, 0)}</span>}
            </li>
          ))}
        </ul>
      )}
      {onCreate && (
        <button
          type="button"
          onClick={onCreate}
          className="inline-flex cursor-pointer items-center gap-2 self-start rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-text hover:border-gold"
        >
          <LineIcon node={LINE_ART.bookPlus} className="h-4 w-4" />
          {addLabel}
        </button>
      )}
    </div>
  );
}

export function PlainPaperSheet({ children, innerClassName = '', role, ariaLabel }: PaperSheetProps) {
  return (
    <div data-doc-page="" className={`relative mx-auto w-full ${PAPER_MAX_WIDTH} rounded-lg border border-border shadow-md`} style={{ background: 'var(--nb-paper)' }}>
      <div className={`relative flex flex-col px-7 py-9 sm:px-11 sm:py-11 ${innerClassName}`} role={role} aria-label={ariaLabel}>
        {children}
      </div>
    </div>
  );
}

export function PlainPageDivider() {
  return <hr aria-hidden="true" className="mx-auto mb-6 w-20 border-0 border-t border-border" />;
}

export function PlainBookPage({ title, meta, children }: BookPageProps) {
  return (
    <PlainPaperSheet>
      {meta && <div className={PAGE_META_CLASS}>{meta}</div>}
      <h2 className={PAGE_TITLE_CLASS}>{title}</h2>
      <PlainPageDivider />
      <div className="text-[15px] leading-[1.7] text-text [overflow-wrap:anywhere] sm:text-[16px] [&_p]:mb-4">{children}</div>
    </PlainPaperSheet>
  );
}
