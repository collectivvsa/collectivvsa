// Turns a chat search page into the search panel's rows, and opens a hit by scrolling to its message in
// the chat being read and marking it. A message the sender just sent is marked where it is.
import type { TFunction } from 'i18next';
import type { SearchCursor, SearchMatch, SearchPage } from '../../api/search';
import { flashWhenSettled } from '../feed/threadView';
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
  const el = chatRow(id);
  try {
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
  }
  if (el) flashWhenSettled(el);
  return el !== undefined;
}

export function showOwnChatMessage(id: string): boolean {
  const el = chatRow(id);
  if (!el) return false;
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch {
  }
  flashWhenSettled(el);
  return true;
}

function chatRow(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-post-id="${id}"]`)].find(
    (row) => !row.closest('[hidden]') && !row.parentElement?.closest('[data-post-id]'),
  );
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
