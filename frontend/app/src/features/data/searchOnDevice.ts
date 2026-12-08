// The Data tab's search, run on this device: it walks a section's pages through the requests the tab makes
// anyway and matches what the tab shows. The query is never sent.
import type { TFunction } from 'i18next';
import type { Fetcher } from '../../api/client';
import { getInitiativeDataCategory } from '../../api/initiatives';
import type { DataSearchMatch, DataSearchPage, WalkedPage } from '../../api/search';
import type { DataRecord } from '../../api/types';
import { renderCopy } from '../../i18n/copy';
import { matchesNeedle, snippetAround } from '../../lib/searchMatch';
import { openedField } from './openedFields';

export const DATA_SEARCH_PAGES = 8;
export const DATA_SEARCH_MAX_MATCHES = 40;
const OPEN_WAIT_MS = 2000;
const OPEN_POLL_MS = 40;

type Shown = { label: string; text: string };

// Withheld values are never matched, and a sealed value only once it has opened on this device.
function shownNow(record: DataRecord, initiativeId: string, t: TFunction): Shown[] | 'pending' {
  const shown: Shown[] = [];
  for (const field of record.fields) {
    const label = renderCopy(t, field.label);
    if (field.opens) {
      const opened = openedField(field.opens, initiativeId);
      if (opened.state === 'pending') return 'pending';
      if (opened.state === 'open') shown.push({ label, text: opened.value ? renderCopy(t, opened.value) : opened.text });
      continue;
    }
    if (!field.accessibleToYou) continue;
    const text = renderCopy(t, field.value);
    if (text) shown.push({ label, text });
  }
  return shown;
}

async function shownOnPage(records: DataRecord[], initiativeId: string, t: TFunction): Promise<Shown[][]> {
  const started = Date.now();
  for (;;) {
    const now = records.map((r) => shownNow(r, initiativeId, t));
    if (!now.includes('pending') || Date.now() - started >= OPEN_WAIT_MS) return now.map((s) => (s === 'pending' ? [] : s));
    await new Promise((resolve) => setTimeout(resolve, OPEN_POLL_MS));
  }
}

function matchIn(shown: Shown[], title: string | null, query: string): { field: string; snippet: string } | null {
  for (const s of shown) if (matchesNeedle(s.text, query)) return { field: s.label, snippet: snippetAround(s.text, query) };
  if (title && matchesNeedle(title, query)) return { field: '', snippet: snippetAround(title, query) };
  return null;
}

export async function searchDataSectionHere(
  fetcher: Fetcher,
  initiativeId: string,
  params: { category: string; query: string; resume?: string | null },
  t: TFunction,
): Promise<DataSearchPage> {
  const matches: DataSearchMatch[] = [];
  const pages: WalkedPage[] = [];
  let scanned = 0;
  let cursor: string | null = params.resume ?? null;
  for (let page = 0; page < DATA_SEARCH_PAGES; page += 1) {
    const result = await getInitiativeDataCategory(fetcher, initiativeId, params.category, cursor);
    pages.push({ cursor, rows: result.records.length });
    const shown = await shownOnPage(result.records, initiativeId, t);
    result.records.forEach((record, index) => {
      scanned += 1;
      const title = record.title !== undefined && record.title !== null ? renderCopy(t, record.title) : null;
      const hit = matchIn(shown[index] ?? [], title, params.query);
      if (hit) matches.push({ cursor, index, title, field: hit.field, snippet: hit.snippet });
    });
    if (!result.pagination.hasMore || !result.pagination.cursor) return { matches, pages, scanned, resume: null };
    cursor = result.pagination.cursor;
    if (matches.length >= DATA_SEARCH_MAX_MATCHES) break;
  }
  return { matches, pages, scanned, resume: cursor };
}
