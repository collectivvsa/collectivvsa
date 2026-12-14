// Turns a chat search page into the search panel's rows, and opens a hit by scrolling to its message in
// the chat being read.
import type { TFunction } from 'i18next';
import type { SearchCursor, SearchMatch, SearchPage } from '../../api/search';
import type { PanelMatch } from './SearchPanel';
import type { SearchBatch } from './useSearch';

export interface ChatMatch extends PanelMatch {
  id: string;
  createdAt: string;
}

function fieldLabel(t: TFunction, field: SearchMatch['field']): string | undefined {
  if (field === 'question') return t('search.field.question');
  if (field === 'option') return t('search.field.option');
  if (field === 'title') return t('search.field.title');
  if (field === 'body') return t('search.field.body');
  return undefined;
}

export function scrollToChatRow(id: string): boolean {
  const el = [...document.querySelectorAll<HTMLElement>(`[data-post-id="${id}"]`)].find(
    (row) => !row.closest('[hidden]') && !row.parentElement?.closest('[data-post-id]'),
  );
  try {
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
  }
  return el !== undefined;
}

export function toChatBatch(t: TFunction, page: SearchPage): SearchBatch<ChatMatch, SearchCursor> {
  return {
    matches: page.matches.map((m) => ({
      key: `${m.id}-${m.field}`,
      id: m.id,
      createdAt: m.createdAt,
      field: fieldLabel(t, m.field),
      snippet: m.snippet,
    })),
    scanned: page.scanned,
    ...(page.unopened ? { unopened: page.unopened } : {}),
    scannedBackTo: page.scannedBackTo,
    cursor: page.cursor,
  };
}
