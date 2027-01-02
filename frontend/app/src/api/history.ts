// Sealing a group's earlier history: the organizing team's app reads the plain posts, documents, fields
// and team messages written before sealed messages went on, and sends each back sealed with the digest of
// what it read.
import type { Fetcher } from './client';
import { noteSecondHalves, type SecondHalfPublic } from '../crypto/secondHalf';

export type HistoryPostKind = 'message' | 'poll' | 'closed-poll' | 'room-meeting';
export interface HistoryItem {
  id: string;
  audience: 'all' | 'leads' | 'verified';
  authorType: 'organizer' | 'participant';
  authorHandle: string | null;
  authorKey: string | null;
  parentId: string | null;
  kind: HistoryPostKind;
  content: string | null;
  question: string | null;
  options: string[] | null;
  where: string | null;
  at?: string | null;
  digest: string;
  createdAt: string;
}
export interface HistoryPage {
  items: HistoryItem[];
  waiting: number;
  next: { createdAt: string; id: string } | null;
}
export type Franked = { sealed: string; frankingKey: string; frankingTag: string };
export interface SealedHistoryItem {
  id: string;
  digest: string;
  content?: Franked;
  question?: Franked;
  options?: Franked[];
  where?: string;
}

export interface HistoryField {
  kind: string;
  id: string;
  channel: 'all' | 'leads' | 'verified';
  purpose: string;
  place?: string;
  text: string;
  digest: string;
}

export interface HistoryDocument {
  id: string;
  channel: 'all' | 'verified';
  title: string;
  body: string;
  version: number;
  createdAt: string;
  digest: string;
  suggestions: HistoryDocumentSuggestion[];
}

export interface HistoryDocumentSuggestion {
  id: string;
  writerHandle: string;
  writerPublicKey: string;
  createdAt: string;
}

export interface HistoryAnnouncement {
  id: string;
  channel: 'all' | 'verified';
  title: string;
  createdAt: string;
  digest: string;
}

export function getHistoryDocuments(fetcher: Fetcher, initiativeId: string, before: string) {
  return fetcher<{ items: HistoryDocument[]; waiting: number; announcements?: HistoryAnnouncement[] }>(
    `/initiatives/${initiativeId}/history/documents?before=${encodeURIComponent(before)}`,
  );
}

export function sealHistoryAnnouncement(fetcher: Fetcher, initiativeId: string, item: { id: string; digest: string; titleSealed: string; before: string }) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history/document-announcements`, { body: item });
}

export function sealHistoryDocument(
  fetcher: Fetcher,
  initiativeId: string,
  item: { id: string; digest: string; titleSealed: string; bodySealed: string; before: string; suggestions: string[] },
) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history/documents`, { body: item });
}

export interface HistoryTeamMessage {
  id: string;
  thread: string;
  author: string;
  memberPublicKey: string;
  second?: SecondHalfPublic;
  text: string;
  where: string | null;
  createdAt: string;
  digest: string;
}
export interface SealedTeamItem { id: string; digest: string; bodySealed: string; inner: string; frankingTag: string; frankingKey: string; whereSealed?: string }

export type HistoryTeamCursor = { createdAt: string; id: string };
export function getHistoryTeam(fetcher: Fetcher, initiativeId: string, before: string, after: HistoryTeamCursor | null = null) {
  const query = new URLSearchParams({ before });
  if (after) {
    query.set('afterAt', after.createdAt);
    query.set('afterId', after.id);
  }
  return fetcher<{ items: HistoryTeamMessage[]; next: HistoryTeamCursor | null; remaining?: number }>(`/initiatives/${initiativeId}/history/team?${query.toString()}`).then((page) => {
    noteSecondHalves((page?.items ?? []).map((m) => ({ publicKey: m.memberPublicKey, second: m.second })));
    return page;
  });
}

export function sealHistoryTeam(fetcher: Fetcher, initiativeId: string, items: SealedTeamItem[]) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history/team`, { body: { items } });
}

export interface HistorySuggestion {
  id: string;
  documentId: string;
  channel: 'all' | 'verified';
  documentTitleSealed: string;
  writerHandle: string;
  writerPublicKey: string;
  second?: SecondHalfPublic;
  proposed: string;
  base: string | null;
  note: string | null;
  createdAt: string;
  digest: string;
}
export type FrankedPart = { inner: string; frankingTag: string; frankingKey: string };
export interface SealedSuggestionItem { id: string; digest: string; suggestionSealed: string; proposal: FrankedPart; base: FrankedPart; note?: FrankedPart }

export function getHistorySuggestions(fetcher: Fetcher, initiativeId: string, before: string) {
  return fetcher<{ items: HistorySuggestion[] }>(`/initiatives/${initiativeId}/history/suggestions?before=${encodeURIComponent(before)}`).then((page) => {
    noteSecondHalves((page?.items ?? []).map((s) => ({ publicKey: s.writerPublicKey, second: s.second })));
    return page;
  });
}

// Marks the history as sealed. The server checks that nothing plain is left first, and afterwards accepts
// members' words only sealed.
export function markHistoryDone(fetcher: Fetcher, initiativeId: string, before: string) {
  return fetcher<{ done: boolean }>(`/initiatives/${initiativeId}/history/done`, { body: { before } });
}

export function sealHistorySuggestion(fetcher: Fetcher, initiativeId: string, item: SealedSuggestionItem) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history/suggestions`, { body: item });
}

// A member's own private bookmark names and labels, sealed by their own app to their own key, which no
// organizer's app holds.
export interface OwnPlainBookmark {
  postId: string;
  channel: 'all' | 'leads' | 'verified';
  text: string;
  createdAt: string;
  digest: string;
}

export const OWN_BOOKMARK_PAGE = 50;

export function getOwnBookmarksForHistory(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ items: OwnPlainBookmark[] }>(`/initiatives/${initiativeId}/history/own-bookmarks`);
}

export function sealOwnBookmarksForHistory(fetcher: Fetcher, initiativeId: string, publicKey: string, items: Array<{ postId: string; digest: string; sealed: string }>) {
  return fetcher<{ sealed: string[]; skipped: Array<{ postId: string; reason: string }> }>(`/initiatives/${initiativeId}/history/own-bookmarks`, { body: { items, publicKey } });
}

export interface OwnPlainLabel {
  postId: string;
  label: 'management' | 'win' | 'whyIn';
  parentId: string | null;
  createdAt: string;
  digest: string;
}

export const OWN_LABEL_PAGE = 50;

export function getOwnLabelsForHistory(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ items: OwnPlainLabel[] }>(`/initiatives/${initiativeId}/history/own-labels`);
}

export function sealOwnLabelsForHistory(fetcher: Fetcher, initiativeId: string, items: Array<{ postId: string; digest: string; sealed: string }>) {
  return fetcher<{ sealed: string[]; skipped: Array<{ postId: string; reason: string }> }>(`/initiatives/${initiativeId}/history/own-labels`, { body: { items } });
}

export interface PlainBlocklistLabel {
  id: string;
  text: string;
  createdAt: string | null;
  digest: string;
}

export const BLOCKLIST_LABEL_PAGE = 50;

export function getBlocklistLabelsForHistory(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ items: PlainBlocklistLabel[] }>(`/initiatives/${initiativeId}/history/blocklist-labels`);
}

export function sealBlocklistLabelsForHistory(fetcher: Fetcher, initiativeId: string, items: Array<{ id: string; digest: string; sealed: string }>) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history/blocklist-labels`, { body: { items } });
}

export function getHistoryFields(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ items: HistoryField[] }>(`/initiatives/${initiativeId}/history/fields`);
}

export function sealHistoryFields(fetcher: Fetcher, initiativeId: string, items: Array<{ kind: string; id: string; digest: string; sealed: string }>) {
  return fetcher<{ sealed: Array<{ kind: string; id: string }>; skipped: Array<{ kind: string; id: string; reason: string }> }>(
    `/initiatives/${initiativeId}/history/fields`,
    { body: { items } },
  );
}

export function getHistoryCount(fetcher: Fetcher, initiativeId: string, before: string) {
  return fetcher<{ remaining: number; waiting: number }>(`/initiatives/${initiativeId}/history/count?before=${encodeURIComponent(before)}`);
}

export function getHistoryPage(fetcher: Fetcher, initiativeId: string, after: HistoryPage['next'], before: string) {
  const query = new URLSearchParams({ before });
  if (after) {
    query.set('afterAt', after.createdAt);
    query.set('afterId', after.id);
  }
  return fetcher<HistoryPage>(`/initiatives/${initiativeId}/history?${query.toString()}`);
}

export function sealHistory(fetcher: Fetcher, initiativeId: string, items: SealedHistoryItem[]) {
  return fetcher<{ sealed: string[]; skipped: Array<{ id: string; reason: string }> }>(`/initiatives/${initiativeId}/history`, { body: { items } });
}
