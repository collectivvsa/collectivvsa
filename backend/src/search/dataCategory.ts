// Searches one Data-tab section by walking the pages the tab itself shows this viewer, so it can only
// find what the tab would show.
import type { Pool } from 'pg';
import type { Initiative } from '../initiatives/repository.js';
import {
  getCategoryPage,
  type ContentDecryptor,
  type DataRecord,
  type InventoryViewer,
} from '../initiatives/dataInventory.js';
import { SEARCH_MAX_MATCHES, matchesNeedle, snippetAround, type SearchCursor } from './repository.js';

export const DATA_SEARCH_PAGES = 8;

export interface DataSearchMatch {
  cursor: string | null;
  index: number;
  title: string | null;
  field: string;
  snippet: string;
}

export interface WalkedPage {
  cursor: string | null;
  rows: number;
}

export interface DataSearchPage {
  matches: DataSearchMatch[];
  pages: WalkedPage[];
  scanned: number;
  cursor: SearchCursor | null;
  resume: string | null;
}

// Only values the viewer may read are matched, so a search cannot confirm a value withheld from them.
function matchIn(record: DataRecord, query: string): { field: string; snippet: string } | null {
  for (const field of record.fields) {
    if (!field.accessibleToYou) continue;
    const value = typeof field.value === 'string' ? field.value : null;
    if (value && matchesNeedle(value, query)) {
      return {
        field: typeof field.label === 'string' ? field.label : '',
        snippet: snippetAround(value, query),
      };
    }
  }
  const title = typeof record.title === 'string' ? record.title : null;
  if (title && matchesNeedle(title, query)) return { field: '', snippet: snippetAround(title, query) };
  return null;
}

// Walks at most eight pages per request, reads each page in full, and returns the page and position of
// each match so the tab can open that page.
export async function searchDataCategory(
  db: Pool,
  initiative: Initiative,
  viewer: InventoryViewer,
  params: { category: string; query: string; resume?: string | null; pageLimit: number },
  mediaUploadsEnabled: boolean,
  km: ContentDecryptor,
): Promise<DataSearchPage | null> {
  const matches: DataSearchMatch[] = [];
  const pages: WalkedPage[] = [];
  let scanned = 0;
  let cursor: string | null = params.resume ?? null;

  for (let page = 0; page < DATA_SEARCH_PAGES; page += 1) {
    const result = await getCategoryPage(
      db,
      initiative,
      viewer,
      params.category,
      { limit: params.pageLimit, cursor },
      mediaUploadsEnabled,
      km,
    );
    if (!result) return page === 0 ? null : { matches, pages, scanned, cursor: null, resume: null };

    pages.push({ cursor, rows: result.records.length });

    result.records.forEach((record, index) => {
      scanned += 1;
      const hit = matchIn(record, params.query);
      if (hit) {
        matches.push({
          cursor,
          index,
          title: typeof record.title === 'string' ? record.title : null,
          field: hit.field,
          snippet: hit.snippet,
        });
      }
    });

    if (!result.hasMore || !result.cursor) return { matches, pages, scanned, cursor: null, resume: null };
    cursor = result.cursor;
    if (matches.length >= SEARCH_MAX_MATCHES) break;
  }

  return { matches, pages, scanned, cursor: null, resume: cursor };
}
