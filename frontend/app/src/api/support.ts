// The conversations a member starts: the one with the operators, and the one with labor
// organizers. The server finds each from the session. Also the follow-ups on reports they filed or on their
// own withheld posts.
import type { Fetcher } from './client';
import type { SupportMessage } from './types';

export interface SupportThreadPageOpts {
  limit?: number;
  before?: { createdAt: string; id: string };
  after?: { createdAt: string; id: string };
}

export function supportThreadQuery(opts?: SupportThreadPageOpts): string {
  const params = new URLSearchParams();
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.before) {
    params.set('beforeCreatedAt', opts.before.createdAt);
    params.set('beforeId', opts.before.id);
  }
  if (opts?.after) {
    params.set('afterCreatedAt', opts.after.createdAt);
    params.set('afterId', opts.after.id);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export type SupportWith = 'team' | 'professional';
const THREAD: Record<SupportWith, string> = { team: '/support/messages', professional: '/support/professional/messages' };

export function getSupportThread(fetcher: Fetcher, who: SupportWith, opts?: SupportThreadPageOpts) {
  return fetcher<{ messages: SupportMessage[] }>(`${THREAD[who]}${supportThreadQuery(opts)}`).then((r) => r.messages);
}

export function sendSupportMessage(fetcher: Fetcher, who: SupportWith, body: string) {
  return fetcher<{ message: SupportMessage }>(THREAD[who], { body: { body } }).then((r) => r.message);
}

export function deleteSupportMessage(fetcher: Fetcher, who: SupportWith, id: string) {
  return fetcher<void>(`${THREAD[who]}/${id}/delete`, { method: 'POST' });
}

export function editSupportMessage(fetcher: Fetcher, who: SupportWith, id: string, body: string) {
  return fetcher<{ message: SupportMessage }>(`${THREAD[who]}/${id}/edit`, { body: { body } }).then((r) => r.message);
}

// A report follow-up is named by an opaque handle, which the server checks against the session.
export interface ReportThreadSummary {
  handle: string;
  kind: 'report' | 'takedown';
  reason: string | null;
  reportedAt: string;
  messageCount: number;
  lastAt: string;
  awaitingYou: boolean;
  unread: number;
  readAt: string | null;
}

export interface ReportThreadList {
  threads: ReportThreadSummary[];
  hasMore?: boolean;
}

export function listReportThreads(fetcher: Fetcher) {
  return fetcher<ReportThreadList>('/support/report-threads');
}

export function getReportThread(fetcher: Fetcher, handle: string, opts?: SupportThreadPageOpts) {
  return fetcher<{ messages: SupportMessage[] }>(
    `/support/report-threads/${encodeURIComponent(handle)}${supportThreadQuery(opts)}`,
  ).then((r) => r.messages);
}

export function markReportThreadRead(fetcher: Fetcher, handle: string, at: string) {
  return fetcher<{ readAt: string | null }>(
    `/support/report-threads/${encodeURIComponent(handle)}/read`,
    { body: { at } },
  );
}

export function sendReportThreadMessage(fetcher: Fetcher, handle: string, body: string) {
  return fetcher<{ message: SupportMessage }>(
    `/support/report-threads/${encodeURIComponent(handle)}/messages`,
    { body: { body } },
  ).then((r) => r.message);
}
