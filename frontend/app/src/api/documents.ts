// Group documents: listing and reading for members, writing for the organizers, and edit suggestions.
// Titles, bodies and suggestions can be sent sealed in the browser.
import type { Fetcher } from './client';
import type { Document, DocumentSummary, DocumentSuggestion, SuggestionStatus } from './types';

export function listDocuments(fetcher: Fetcher, initiativeId: string) {
  return fetcher<DocumentSummary[]>(`/initiatives/${initiativeId}/documents`);
}

export function getDocument(fetcher: Fetcher, documentId: string) {
  return fetcher<Document>(`/documents/${documentId}`);
}

export function createDocument(
  fetcher: Fetcher,
  initiativeId: string,
  params: ({ title: string; body: string } | { titleSealed: string; bodySealed: string }) & { verifiedOnly?: boolean },
) {
  return fetcher<Document>(`/initiatives/${initiativeId}/documents`, { body: params });
}

export function editDocument(
  fetcher: Fetcher,
  documentId: string,
  body: string | { body: string; title?: string } | { bodySealed: string; titleSealed?: string },
  expectedVersion: number,
  title?: string,
) {
  const texts = typeof body === 'string' ? (title === undefined ? { body } : { body, title }) : body;
  return fetcher<Document>(`/documents/${documentId}/edit`, { body: { ...texts, expectedVersion } });
}

export function deleteDocument(fetcher: Fetcher, documentId: string) {
  return fetcher<void>(`/documents/${documentId}`, { method: 'DELETE' });
}

export function suggestEdit(
  fetcher: Fetcher,
  documentId: string,
  params:
    | { proposedBody: string; note?: string; baseBody: string; baseVersion: number }
    | { suggestionSealed: string; authorKey: string; baseVersion: number },
) {
  return fetcher<DocumentSuggestion>(`/documents/${documentId}/suggestions`, { body: params });
}

// Suggestions come a page at a time: the organizers see all of them, a member only their own.
export function listSuggestions(fetcher: Fetcher, documentId: string, after?: string | null) {
  const qs = after ? `?after=${encodeURIComponent(after)}` : '';
  return fetcher<{ suggestions: DocumentSuggestion[]; hasMore: boolean; cursor: string | null; total: number }>(
    `/documents/${documentId}/suggestions${qs}`,
  );
}

export function resolveSuggestion(fetcher: Fetcher, documentId: string, suggestionId: string, status: Exclude<SuggestionStatus, 'open'>) {
  return fetcher<{ id: string; status: string }>(`/documents/${documentId}/suggestions/${suggestionId}/resolve`, {
    body: { status },
  });
}

export function acceptSuggestion(
  fetcher: Fetcher,
  documentId: string,
  suggestionId: string,
  mergedBody: string | { mergedBody: string } | { mergedBodySealed: string; titleSealed?: string },
  expectedVersion: number,
) {
  const text = typeof mergedBody === 'string' ? { mergedBody } : mergedBody;
  return fetcher<Document>(`/documents/${documentId}/suggestions/${suggestionId}/accept`, {
    body: { ...text, expectedVersion },
  });
}
