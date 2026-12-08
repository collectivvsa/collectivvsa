// Bookmarks on posts: a member's private ones and the organizers' shared ones, per channel. A name can be
// sent sealed with its channel's key.
import type { Fetcher } from './client';

export type BookmarkScope = 'private' | 'global';

export interface Bookmark {
  postId: string;
  name: string;
  scope: BookmarkScope;
  mine: boolean;
  highPriority: boolean;
  postCreatedAt?: string;
  nameSealed?: true;
  createdAt?: string;
  audience?: 'all' | 'leads' | 'verified';
}

export function listBookmarks(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ bookmarks: Bookmark[] }>(`/initiatives/${initiativeId}/bookmarks`);
}

export function listRoomBookmarks(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ bookmarks: Bookmark[] }>(`/initiatives/${initiativeId}/room/bookmarks`);
}

export function listVerifiedBookmarks(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ bookmarks: Bookmark[] }>(`/initiatives/${initiativeId}/verified/bookmarks`);
}

export function setBookmark(fetcher: Fetcher, postId: string, name: string | { name: string } | { nameSealed: string }, scope: BookmarkScope, highPriority = false) {
  const text = typeof name === 'string' ? { name } : name;
  return fetcher<{ bookmark: Bookmark }>(`/posts/${postId}/bookmark`, { body: { ...text, scope, highPriority } });
}

export function removeBookmark(fetcher: Fetcher, postId: string, scope: BookmarkScope) {
  return fetcher<{ removed: boolean }>(`/posts/${postId}/bookmark/delete`, { body: { scope } });
}
