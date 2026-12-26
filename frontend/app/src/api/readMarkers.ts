// How far a member has read in each chat, as one time per chat, and the unread counts. Served only to that
// member, and moved only forward.
import type { Fetcher } from './client';

export type ReadChannel = 'feed' | 'room' | 'support' | 'reportThreads' | 'team' | 'verified' | 'professional';
export type ReadMarkers = Record<'feed' | 'room' | 'support', string | null> & {
  reportThreads?: string | null;
  team?: string | null;
  verified?: string | null;
  professional?: string | null;
};
export type UnreadCounts = Record<'feed' | 'room' | 'support', number> & {
  reportThreads?: number;
  team?: number;
  verified?: number;
  professional?: number;
};
export type ReadState = ReadMarkers & { unread: UnreadCounts };

export function getReadMarkers(fetcher: Fetcher, initiativeId: string): Promise<ReadState> {
  return fetcher<ReadState>(`/initiatives/${initiativeId}/read-markers`);
}

export function postReadMarkers(
  fetcher: Fetcher,
  initiativeId: string,
  at: Partial<Record<ReadChannel, string>>,
  keepalive = false,
): Promise<ReadState> {
  return fetcher<ReadState>(`/initiatives/${initiativeId}/read-markers`, { body: at, keepalive });
}
