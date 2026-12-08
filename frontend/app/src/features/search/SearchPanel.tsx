// The search box for one place: sends the term to that place's own search, a batch at a time, and says how
// much was searched and how far back. The results are held in this screen's memory only.
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { describeError } from '../../api/client';
import { formatDate, formatNumber } from '../../i18n/dates';
import type { SearchCursor } from '../../api/search';
import { useSearch, type SearchBatchFetcher, type SearchMatchLike } from './useSearch';
import { AnchoredSearchRow } from '../chat/anchoredSearchRow';

export interface PanelMatch extends SearchMatchLike {
  key: string;
  createdAt?: string | null;
  field?: string;
}

export function SearchPanel<M extends PanelMatch, C = SearchCursor>({
  label,
  fetchBatch,
  onOpen,
  unit = 'messages',
  leading,
  note,
}: {
  leading?: ReactNode;
  label: string;
  fetchBatch: SearchBatchFetcher<M, C>;
  unit?: 'messages' | 'documents' | 'records';
  note?: string;
  onOpen: (match: M) => void;
}) {
  const { t } = useTranslation();
  const search = useSearch<M, C>(fetchBatch);
  const placeholder = label;
  const unitWord = (count: number) =>
    unit === 'documents'
      ? t('search.unitDocuments', { count })
      : unit === 'records'
        ? t('search.unitRecords', { count })
        : t('search.unit', { count });
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const anchoredRow = useContext(AnchoredSearchRow);
  const compact = anchoredRow != null;
  const [fieldOpen, setFieldOpen] = useState(false);
  const showField = !compact || fieldOpen || search.query.length > 0;
  useEffect(() => {
    if (compact && fieldOpen) inputRef.current?.focus();
  }, [compact, fieldOpen]);
  const closeField = () => {
    setDraft('');
    search.clear();
    setFieldOpen(false);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    search.start(draft);
  };

  return (
    <div className="flex flex-col gap-2">
      {compact && (
        <div className="flex items-center gap-2" data-testid="anchored-search-row">
          {leading}
          <div className="flex min-w-0 flex-1 justify-center">{anchoredRow}</div>
          {showField ? (
            <button
              type="button"
              onClick={closeField}
              aria-expanded
              aria-label={t('search.clear')}
              title={t('search.clear')}
              className="mark-lift inline-flex shrink-0 items-center border-0 bg-transparent p-1 cursor-pointer"
            >
              <Mark name="close" className="h-4 w-auto" fill="var(--mark-neutral)" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setFieldOpen(true)}
              aria-expanded={false}
              aria-label={t('search.go')}
              title={t('search.go')}
              className="mark-lift inline-flex shrink-0 items-center border-0 bg-transparent p-1 cursor-pointer"
            >
              <Mark name="search" className="h-5 w-auto" fill="var(--mark-neutral)" />
            </button>
          )}
        </div>
      )}
      {showField && (
      <form onSubmit={submit} className="flex items-center gap-2">
        {!compact && leading}
        <input
          ref={inputRef}
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={placeholder}
          placeholder={placeholder}
          className="font-body bg-bg border border-border text-text min-w-0 flex-1 px-3 py-1.5 rounded-md text-[14px] outline-none focus:border-gold [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
        />
        <button
          type="submit"
          disabled={draft.trim().length < 2}
          aria-label={t('search.go')}
          title={t('search.go')}
          className="mark-lift inline-flex shrink-0 items-center border-0 bg-transparent p-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Mark name="search" className="h-5 w-auto" fill="var(--mark-neutral)" />
        </button>
        {!compact && (search.query || search.matches.length > 0) && (
          <button
            type="button"
            onClick={() => {
              setDraft('');
              search.clear();
              inputRef.current?.focus();
            }}
            aria-label={t('search.clear')}
            title={t('search.clear')}
            className="mark-lift inline-flex shrink-0 items-center border-0 bg-transparent p-1 cursor-pointer"
          >
            <Mark name="close" className="h-4 w-auto" fill="var(--mark-neutral)" />
          </button>
        )}
      </form>
      )}

      {search.query.length >= 2 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <span>
              {search.scannedBackTo
                ? t('search.progressBackTo', {
                    count: search.scanned,
                    scanned: formatNumber(search.scanned),
                    unit: unitWord(search.scanned),
                    when: formatDate(search.scannedBackTo),
                  })
                : t('search.progress', {
                    count: search.scanned,
                    scanned: formatNumber(search.scanned),
                    unit: unitWord(search.scanned),
                  })}
            </span>
            {search.running && (
              <button
                type="button"
                onClick={search.stop}
                className="font-body rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:text-text cursor-pointer"
              >
                {t('search.stop')}
              </button>
            )}
            {!search.running && !search.complete && (
              <button
                type="button"
                onClick={search.resume}
                className="font-body rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:text-text cursor-pointer"
              >
                {t('search.keepSearching')}
              </button>
            )}
          </div>

          <p className="text-muted text-[11px] leading-relaxed">{note ?? t('search.note')}</p>

          {search.unopened > 0 && (
            <p className="text-muted text-[11px] leading-relaxed">
              {t('search.lockedNotSearched', { count: search.unopened, unopened: formatNumber(search.unopened) })}
            </p>
          )}

          {search.error != null && (
            <p role="alert" className="text-danger-fg text-xs">
              {describeError(t, search.error, 'search.error')}
            </p>
          )}

          {search.matches.length === 0 && !search.running && search.error == null && (
            <p className="text-muted text-sm">
              {search.complete ? t('search.emptyComplete') : t('search.emptySoFar')}
            </p>
          )}

          {search.matches.length > 0 && (
            <ul className="flex max-h-[40vh] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1">
              {search.matches.map((m) => (
                <li key={m.key}>
                  <button
                    type="button"
                    onClick={() => onOpen(m)}
                    className="mark-lift w-full flex items-start gap-2 rounded border border-border/50 bg-transparent px-2 py-1.5 text-left hover:bg-border/5 cursor-pointer"
                  >
                    <Mark name="forwardArrow" className="mt-0.5 h-3 w-auto shrink-0" fill="var(--mark-quiet)" aria-hidden />
                    <span className="min-w-0 flex-1">
                      {(m.createdAt || m.field) && (
                        <span className="block text-[11px] text-muted">
                          {m.createdAt ? formatDate(m.createdAt) : ''}
                          {m.createdAt && m.field ? ' · ' : ''}
                          {m.field ?? ''}
                        </span>
                      )}
                      <span className="block text-[13px] text-text [overflow-wrap:anywhere]">{m.snippet}</span>
                      {(m as { historySealed?: true }).historySealed === true && (
                        <span className="block text-[11px] text-muted" data-testid="search-history-sealed">{t('feed.historySealed')}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
