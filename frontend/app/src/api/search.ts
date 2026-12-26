// Search. In the feed, the organizers' room, the Verified chat, documents and the team conversations, the
// search words stay on the device: the app asks for batches and matches them itself.
import type { Fetcher } from './client';
import type { PostAuthorType } from './types';
import { withoutOurFlags } from '../features/e2ee/ourFlags';
import { matchesNeedle, snippetAround } from '../lib/searchMatch';
import { announcementIsOurs, recogniseAnnouncement } from '../features/feed/automatedAnnouncement';

export type SearchScope = 'feed' | 'room' | 'verified' | 'documents' | 'support' | 'professional' | 'reportThread' | 'team' | 'teamThread';

export interface SearchCursor {
  createdAt: string;
  id: string;
}

export interface SearchMatch {
  id: string;
  createdAt: string;
  field: 'content' | 'question' | 'option' | 'title' | 'body';
  snippet: string;
  historySealed?: true;
}

export interface SearchPage {
  matches: SearchMatch[];
  scanned: number;
  scannedBackTo: string | null;
  cursor: SearchCursor | null;
  sealed?: Array<{
    id: string;
    createdAt: string;
    contentSealed: string;
    authorType: PostAuthorType;
    authorHandle: string | null;
    frankingTag?: string | null;
    authorKey?: string | null;
    historySealed?: true;
    optionTags?: string[];
    field?: 'question';
    strikeEvent?: string;
    meetingEvent?: string;
    testEvent?: string;
    titleSealed?: string;
    verifiedOnly?: boolean;
    optionsSealed?: string[];
  }>;
  unopened?: number;
  plain?: Array<{ id: string; createdAt: string; field: SearchMatch['field']; text: string }>;
}

// Support threads are conversations with the operators, or with labor organizers, and their searches do
// send the words.
const SEALED_SCOPES: ReadonlySet<SearchScope> = new Set<SearchScope>(['feed', 'room', 'verified', 'documents', 'team', 'teamThread']);

export function queryStaysHere(scope: SearchScope): boolean {
  return SEALED_SCOPES.has(scope);
}

// One batch per call, as a POST: words that are sent go in the body, never the address. When the words
// stay here, a plain text the server returns is matched only if it is one of the app's own announcements.
export function searchInitiative(
  fetcher: Fetcher,
  initiativeId: string,
  params: {
    scope: SearchScope;
    query: string;
    cursor?: SearchCursor | null;
    handle?: string;
  },
) {
  const quiet = queryStaysHere(params.scope);
  return fetcher<SearchPage>(`/initiatives/${initiativeId}/search`, {
    body: {
      scope: params.scope,
      ...(quiet ? {} : { query: params.query }),
      ...(params.cursor ? { cursor: params.cursor } : {}),
      ...(params.handle ? { handle: params.handle } : {}),
    },
  }).then(({ plain, ...page }) => ({
    ...page,
    matches: quiet
      ? (plain ?? [])
        .filter((p) => {
          const match = recogniseAnnouncement(p.text);
          return match !== null && announcementIsOurs(match, {}) && matchesNeedle(p.text, params.query);
        })
        .map((p) => ({ id: p.id, createdAt: p.createdAt, field: p.field, snippet: snippetAround(p.text, params.query) }))
      : (page.matches ?? []).map((m) => withoutOurFlags(m, ['historySealed'])),
  }));
}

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
  resume: string | null;
}

