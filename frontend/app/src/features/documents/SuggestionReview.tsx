// Where the organizers review suggestions on a document: the list, and the chosen suggestion marked in the
// page, to apply, apply with edits, or dismiss. What is applied is the merged body made here.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentSuggestion } from '../../api/types';
import { computeDiff, mergeDiff, threeWayMerge } from './trackChanges';
import { hasConflictMarkers, renderMarkdownWithConflicts, splitConflicts, type DocSegment } from './markdown';
import { DocumentEditor } from './DocumentEditor';
import { assembleConflicts, ConflictBox, nextChoice, type Choice } from './ConflictResolver';
import { Mark } from '../../components/marks';
import { shortDateTime } from '../../i18n/dates';
import { renderDocumentWithChanges } from './documentChanges';
import { BookPage } from './BookPage';
import { BookmarkClip } from '../feed/BookmarkClip';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { KeyChangeNotice } from '../e2ee/AuthorKeyNotice';
import { SuggestionSealNote } from '../e2ee/PostSealNote';

// A suggestion that did not open can be dismissed, but is never reviewed or applied.
export function unopened(s: DocumentSuggestion): boolean {
  const opened = (s as { opened?: string }).opened;
  return opened !== undefined && opened !== 'open';
}

const CLIP_SIZE = 34;
const CLIP_INSET = -4;
const CLIP_TONE: Record<string, string> = {
  added: 'text-gold',
  removed: 'text-red',
  off: 'text-muted',
  conflict: 'text-teal',
  chosen: 'text-gold',
};

export function DocumentWithSuggestions({
  initiativeId,
  title,
  meta,
  body,
  version,
  suggestions,
  total,
  pager,
  busy,
  error,
  onApply,
  onDismiss,
}: {
  initiativeId?: string;
  title: string;
  meta?: string;
  body: string;
  version: number;
  suggestions: DocumentSuggestion[];
  total?: number;
  pager?: {
    hasMore: boolean;
    hasEarlier: boolean;
    busy: boolean;
    onLoadMore: () => void;
    onLoadEarlier: () => void;
  };
  busy: boolean;
  error?: string;
  onApply: (suggestionId: string, mergedBody: string) => void;
  onDismiss: (suggestionId: string) => void;
}) {
  const { t } = useTranslation();
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = suggestions.find((s) => s.id === activeId) ?? null;

  return (
    <>
      {active && unopened(active) ? (
        <>
          <BookPage title={title} meta={meta}>
            {renderMarkdownWithConflicts(body)}
          </BookPage>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2">
            <span className="text-[12px]">{t('documents.suggestionUnreadable')}</span>
            <span className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveId(null)}
                className="text-[13px] rounded-md border border-border px-3 py-1 hover:bg-border/10 cursor-pointer"
              >
                {t('documents.stopReviewing')}
              </button>
              <button
                type="button"
                onClick={() => onDismiss(active.id)}
                disabled={busy}
                className="text-[13px] rounded-md border border-border px-3 py-1 hover:bg-border/10 cursor-pointer disabled:opacity-50"
              >
                {t('documents.dismiss')}
              </button>
            </span>
          </div>
        </>
      ) : active ? (
        <ActiveReview
          key={`${active.id}:${version}`}
          initiativeId={initiativeId}
          suggestion={active}
          currentBody={body}
          title={title}
          meta={meta}
          busy={busy}
          error={error}
          onApply={(merged) => onApply(active.id, merged)}
          onDismiss={() => onDismiss(active.id)}
          onStop={() => setActiveId(null)}
        />
      ) : (
        <BookPage title={title} meta={meta}>
          {renderMarkdownWithConflicts(body)}
        </BookPage>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="font-display text-base">{t('documents.suggestionsHeading', { count: total ?? suggestions.length })}</h3>
        {suggestions.length === 0 ? (
          <p className="text-sm text-muted">{t('documents.noSuggestions')}</p>
        ) : (
          <>
            <p className="text-[11px] text-muted">{t('documents.pickSuggestionHint')}</p>
            {pager?.hasEarlier && (
              <button
                type="button"
                onClick={pager.onLoadEarlier}
                disabled={pager.busy}
                className="self-start font-body text-sm px-3 py-1.5 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
              >
                {t('data.loadEarlier')}
              </button>
            )}
            {suggestions.map((s) => (
              <SuggestionRow
                key={s.id}
                suggestion={s}
                active={s.id === active?.id}
                onSelect={() => setActiveId((id) => (id === s.id ? null : s.id))}
              />
            ))}
            {pager?.hasMore && (
              <button
                type="button"
                onClick={pager.onLoadMore}
                disabled={pager.busy}
                className="self-start font-body text-sm px-3 py-1.5 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
              >
                {t('data.loadMore')}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

// A suggestion that did not open shows no name. Otherwise its writer is named once their sealed name opens
// and checks under their handle.
function SuggestionRow({
  suggestion,
  active,
  onSelect,
}: {
  suggestion: DocumentSuggestion;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const suggester = unopened(suggestion) ? null : shownName(suggestion.suggesterName, suggestion.suggesterUsername, suggestion.suggesterHandle ?? '');
  const author = suggester ? `@${suggester}` : t('documents.aMember');

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={`flex w-full items-start gap-2 rounded-md border p-3 text-left cursor-pointer ${
        active ? 'border-gold bg-gold/10' : 'border-border bg-surface/40 hover:bg-border/5'
      }`}
    >
      <Mark
        name={active ? 'check' : 'chevronEndUp'}
        className="mt-0.5 h-4 w-auto shrink-0"
        fill={active ? 'var(--color-gold)' : 'var(--mark-quiet)'}
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[11px] text-muted">
          {t('documents.suggestionFrom', { author })} &middot; {shortDateTime(suggestion.createdAt)}
        </span>
        {suggestion.note && <span className="text-[12px] italic text-muted">{suggestion.note}</span>}
      </span>
    </button>
  );
}

// The suggestion is merged onto the current body with a three-way merge, so applying it never undoes edits
// made since. Each change can be switched off before the result is applied.
function ActiveReview({
  initiativeId,
  suggestion,
  currentBody,
  title,
  meta,
  busy,
  error,
  onApply,
  onDismiss,
  onStop,
}: {
  initiativeId?: string;
  suggestion: DocumentSuggestion;
  currentBody: string;
  title: string;
  meta?: string;
  busy: boolean;
  error?: string;
  onApply: (mergedBody: string) => void;
  onDismiss: () => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const suggester = shownName(suggestion.suggesterName, suggestion.suggesterUsername, suggestion.suggesterHandle ?? '');
  const author = suggester ? `@${suggester}` : t('documents.aMember');

  const review = useMemo(() => {
    const { merged, conflict } =
      suggestion.baseBody == null
        ? { merged: suggestion.proposedBody, conflict: false }
        : threeWayMerge(suggestion.baseBody, suggestion.proposedBody, currentBody);
    return { merged, conflict, parts: computeDiff(currentBody, merged) };
  }, [suggestion.baseBody, suggestion.proposedBody, currentBody]);

  const segments = useMemo(() => (review.conflict ? splitConflicts(review.merged) : []), [review]);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [decisions, setDecisions] = useState<Record<number, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState('');
  const toggle = (i: number) => setDecisions((d) => ({ ...d, [i]: !(d[i] ?? true) }));

  const choose = (index: number, choice: Choice) => {
    setChoices((c) => ({ ...c, [index]: choice }));
    setDecisions({});
  };
  const cycle = (index: number) => choose(index, nextChoice(choices[index] ?? 'both'));

  const assembled = useMemo(
    () => (review.conflict ? assembleConflicts(segments, choices) : { body: review.merged, regions: [] }),
    [review, segments, choices],
  );
  const parts = useMemo(
    () => (review.conflict ? computeDiff(currentBody, assembled.body) : review.parts),
    [review, currentBody, assembled.body],
  );
  const reviewMerged = mergeDiff(parts, decisions);

  const pageRef = useRef<HTMLDivElement | null>(null);

  const [clips, setClips] = useState<
    { top: number; left: number; tone: string; change: number | null; conflict: number | null }[]
  >([]);
  useEffect(() => {
    const host = pageRef.current;
    if (!host) return;
    const measure = () => {
      const sheet = host.querySelector<HTMLElement>('[data-doc-page]');
      if (!sheet) {
        setClips([]);
        return;
      }
      const base = host.getBoundingClientRect();
      const left = sheet.getBoundingClientRect().left - base.left;
      const found: { top: number; left: number; tone: string; change: number | null; conflict: number | null }[] = [];
      for (const el of host.querySelectorAll<HTMLElement>('[data-doc-tone]')) {
        const box = el.getBoundingClientRect();
        const top = box.top - base.top + box.height / 2;
        const tone = el.getAttribute('data-doc-tone') ?? 'off';
        const raw = el.getAttribute('data-doc-change');
        const change = raw === null ? null : Number(raw);
        const rawConflict = el.getAttribute('data-doc-conflict');
        const conflict = rawConflict === null ? null : Number(rawConflict);
        const sameLine = found.find((c) => Math.abs(c.top - top) < 8);
        if (sameLine) {
          if (sameLine.tone === 'off' && tone !== 'off') {
            sameLine.tone = tone;
            sameLine.change = change;
            sameLine.conflict = conflict;
          }
          continue;
        }
        found.push({ top, left, tone, change, conflict });
      }
      setClips(found);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, [editing, decisions, parts, choices]);

  useEffect(() => {
    if (editing) return;
    const host = pageRef.current;
    if (!host) return;

    const target = host.querySelector('[data-doc-change], [data-doc-conflict]');
    try {
      (target ?? host).scrollIntoView({ behavior: 'smooth', block: target ? 'center' : 'start' });
    } catch {
    }
  }, [editing, review.conflict]);

  const ghost = 'text-[13px] rounded-md border border-border px-3 py-1 hover:bg-border/10 cursor-pointer disabled:opacity-50';
  const primary = 'text-[13px] rounded-md bg-gold text-on-gold font-semibold px-3 py-1 hover:opacity-90 cursor-pointer disabled:opacity-50';

  const dismiss = (
    <button type="button" onClick={onDismiss} disabled={busy} className={ghost}>
      {t('documents.dismiss')}
    </button>
  );

  const banner = (
    <div className="sticky bottom-0 z-30 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-md border border-border bg-surface px-3 py-2 shadow-[0_3px_0_var(--color-border)]">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12px]">
            {editing
              ? t('documents.editMergedHeading', { author })
              : `${t('documents.reviewingSuggestion', { author })} · ${shortDateTime(suggestion.createdAt)}`}
          </span>
          {suggestion.note && !editing && (
            <span className="text-[12px] italic text-text">{`“${suggestion.note}”`}</span>
          )}
          {(suggestion as { historySealed?: true }).historySealed && !editing && (
            <span className="text-[11px] text-muted" data-testid="suggestion-history-sealed">{t('feed.historySealed')}</span>
          )}
          {initiativeId && !editing && <SuggestionSealNote initiativeId={initiativeId} suggestion={suggestion} />}
          {initiativeId && suggestion.suggesterHandle && !editing && (
            <KeyChangeNotice
              initiativeId={initiativeId}
              handle={suggestion.suggesterHandle}
              authorKey={suggestion.textSealed && suggestion.authorKey && !(suggestion as { historySealed?: true }).historySealed ? suggestion.authorKey : undefined}
              name={suggestion.suggesterName}
            />
          )}
          {!editing && <span className="text-[11px] text-muted">{t('documents.trackChangesHint')}</span>}
          {!editing && (
            <button
              type="button"
              onClick={onStop}
              className="mark-lift inline-flex w-fit items-center gap-1 text-[11px] text-muted hover:text-text cursor-pointer"
            >
              <Mark name="arrowLeft" className="h-3 w-auto shrink-0" fill="var(--mark-quiet)" />{' '}
              {t('documents.stopReviewing')}
            </button>
          )}
        </span>

        <span className="flex flex-wrap items-center gap-2">
          {dismiss}
          {editing ? (
            <>
              <button type="button" onClick={() => setEditing(false)} disabled={busy} className={ghost}>
                {t('documents.backToReview')}
              </button>
              <button
                type="button"
                onClick={() => onApply(edited)}
                disabled={busy || !edited.trim() || hasConflictMarkers(edited)}
                className={primary}
              >
                {t('documents.saveEdited')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setEdited(reviewMerged);
                  setEditing(true);
                }}
                disabled={busy}
                className={ghost}
              >
                {t('documents.acceptWithEdits')}
              </button>
              <button type="button" onClick={() => onApply(reviewMerged)} disabled={busy} className={primary}>
                {t('documents.applyChanges')}
              </button>
            </>
          )}
        </span>
        {error && (
          <p role="alert" className="basis-full text-sm text-red m-0">
            {error}
          </p>
        )}
    </div>
  );

  return (
    <div ref={pageRef} className="relative flex flex-col gap-3">
      {editing ? (
        <DocumentEditor value={edited} onChange={setEdited} title={title} meta={meta} />
      ) : (
        <BookPage title={title} meta={meta}>
          {renderDocumentWithChanges({
            parts,
            decisions,
            onToggle: toggle,
            toggleTitle: t('documents.toggleChange'),
            blocks: assembled.regions.map((r) => ({
              start: r.start,
              end: r.end,
              node: (
                <ConflictBox
                  key={r.index}
                  segment={segments[r.index] as Extract<DocSegment, { kind: 'conflict' }>}
                  index={r.index}
                  choice={choices[r.index] ?? 'both'}
                  onChoose={choose}
                />
              ),
            })),
          })}
        </BookPage>
      )}

      {!editing &&
        clips.map((c, i) => {
          const style = { top: c.top - CLIP_SIZE / 2, left: c.left + CLIP_INSET, width: CLIP_SIZE, height: CLIP_SIZE };
          const tone = CLIP_TONE[c.tone] ?? CLIP_TONE.off;
          if (c.change === null && c.conflict === null) {
            return (
              <span key={`${i}-${c.top}`} aria-hidden data-doc-clip={c.tone} className={`pointer-events-none absolute ${tone}`} style={style}>
                <BookmarkClip className="h-full w-full" />
              </span>
            );
          }
          const isChange = c.change !== null;
          const selector = isChange ? `[data-doc-change="${c.change}"]` : `[data-doc-conflict="${c.conflict}"]`;
          const mark = () => pageRef.current?.querySelector<HTMLElement>(selector);
          const label = isChange ? t('documents.toggleChange') : t('documents.conflictCycle');
          return (
            <button
              key={`${i}-${c.top}`}
              type="button"
              data-doc-clip={c.tone}
              title={label}
              aria-label={label}
              onClick={() => (isChange ? toggle(c.change!) : cycle(c.conflict!))}
              onMouseEnter={() => mark()?.setAttribute('data-doc-hover', '')}
              onMouseLeave={() => mark()?.removeAttribute('data-doc-hover')}
              onFocus={() => mark()?.setAttribute('data-doc-hover', '')}
              onBlur={() => mark()?.removeAttribute('data-doc-hover')}
              className={`mark-lift absolute cursor-pointer ${tone}`}
              style={style}
            >
              <BookmarkClip className="h-full w-full" />
            </button>
          );
        })}

      {editing && hasConflictMarkers(edited) && <p className="text-[12px] text-red">{t('documents.resolveConflictFirst')}</p>}

      {banner}
    </div>
  );
}
