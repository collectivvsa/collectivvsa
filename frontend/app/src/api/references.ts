// Messages that reference the member: replies to what they wrote and posts that name them, per channel,
// cleared all at once. Also the organizers' names for the @ picker.
import type { Fetcher } from './client';
import type { SealedName } from './types';

export type ReferenceKind = 'reply' | 'mention';

export interface ReferenceEntry {
  postId: string;
  createdAt: string;
  kind: ReferenceKind;
}

export interface ReferenceSummary {
  entries: ReferenceEntry[];
  total: number;
  dismissedAt: string | null;
}

export type ReferenceChannel = 'feed' | 'room' | 'verified';

export function listReferences(fetcher: Fetcher, initiativeId: string, channel: ReferenceChannel) {
  return fetcher<ReferenceSummary>(`/initiatives/${initiativeId}/references?channel=${channel}`);
}

export function dismissReferences(fetcher: Fetcher, initiativeId: string, channel: ReferenceChannel) {
  return fetcher<{ entries: ReferenceEntry[]; total: number }>(
    `/initiatives/${initiativeId}/references/dismiss`,
    { body: { channel } },
  );
}

export function listLeadNames(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ names: string[]; leads?: Array<{ username: string | null; name: SealedName | null }> }>(`/initiatives/${initiativeId}/leads`);
}
