// Reads the request log from Cloud Logging through a log view holding only the calls listed one by one, a
// page at a time, newest first. In an address no route matched, any part that could be a group code or an
// ID is masked before it reaches the console.
import { INITIATIVE_ID_ALPHABET, INITIATIVE_ID_LENGTH } from '../initiatives/id.js';
import { INVITE_ENDING_LENGTH } from '../initiatives/inviteEnding.js';

export type RequestLogAnswer = 'all' | 'errors' | '4xx' | '5xx';

export interface RequestLogQuery {
  pageToken?: string;
  answer: RequestLogAnswer;
  operator: boolean;
  uptime: boolean;
  route?: string;
  from?: string;
  to?: string;
}

export interface RequestLogRow {
  time: string;
  call: string;
  status: number;
  tookMs: number | null;
  operator: boolean;
  unmatched: boolean;
}

export interface RequestLogPage {
  rows: RequestLogRow[];
  nextPageToken: string | null;
}

export type RequestLogReader = (query: RequestLogQuery) => Promise<RequestLogPage>;

export const REQUEST_LOG_PAGE_SIZE = 100;
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export class RequestLogQueryError extends Error {
  constructor(readonly field: string) {
    super(`request log query: ${field} is not usable`);
  }
}

const HIDE_ANSWERED_READINESS =
  'NOT (jsonPayload.res.method="GET" AND jsonPayload.res.route="/readyz" AND jsonPayload.res.statusCode<400)';

const ROUTE_FILTER = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/[A-Za-z0-9_:./*-]{0,160})$/;

function isoOrThrow(value: string, field: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new RequestLogQueryError(field);
  return at.toISOString();
}

// Builds the Cloud Logging filter from the console's choices. Every value is checked against a fixed
// shape first, so nothing typed can widen what is read.
export function requestLogFilter(query: RequestLogQuery, now: Date = new Date()): string {
  const parts = ['jsonPayload.msg="request completed"'];
  parts.push(query.operator ? '(labels.request_log="exact" OR labels.request_log="operator")' : 'labels.request_log="exact"');
  if (!query.uptime) parts.push(HIDE_ANSWERED_READINESS);
  if (query.answer === 'errors') parts.push('jsonPayload.res.statusCode>=400');
  else if (query.answer === '4xx') parts.push('jsonPayload.res.statusCode>=400', 'jsonPayload.res.statusCode<500');
  else if (query.answer === '5xx') parts.push('jsonPayload.res.statusCode>=500');
  if (query.route) {
    const m = ROUTE_FILTER.exec(query.route);
    if (!m) throw new RequestLogQueryError('route');
    parts.push(`jsonPayload.res.method="${m[1]}"`, `jsonPayload.res.route="${m[2]}"`);
  }
  const from = query.from ? isoOrThrow(query.from, 'from') : new Date(now.getTime() - LOOKBACK_MS).toISOString();
  parts.push(`timestamp>="${from}"`);
  if (query.to) parts.push(`timestamp<="${isoOrThrow(query.to, 'to')}"`);
  return parts.join(' AND ');
}

const COULD_BE_GROUP_CODE = new RegExp(
  `^[${INITIATIVE_ID_ALPHABET}]{${INITIATIVE_ID_LENGTH}}(-?[${INITIATIVE_ID_ALPHABET}]{${INVITE_ENDING_LENGTH}})?$`,
  'i',
);

export function maskPath(path: string): string {
  const masked = path
    .split('/')
    .map((segment) =>
      segment !== '' && (/\d/.test(segment) || COULD_BE_GROUP_CODE.test(segment) || segment.length > 24) ? '…' : segment,
    )
    .join('/');
  return masked.length > 160 ? `${masked.slice(0, 159)}…` : masked;
}

interface LoggedReply {
  statusCode?: unknown;
  method?: unknown;
  route?: unknown;
  path?: unknown;
}

export interface EntriesListReply {
  entries?: Array<{
    timestamp?: string;
    labels?: Record<string, unknown>;
    jsonPayload?: { res?: LoggedReply; responseTime?: unknown };
  }>;
  nextPageToken?: string;
}

// Turns log lines into rows: time, method and route (or the masked path), status and duration. A line
// without those fields is skipped.
export function rowsFromEntries(entries: NonNullable<EntriesListReply['entries']>): RequestLogRow[] {
  const rows: RequestLogRow[] = [];
  for (const entry of entries) {
    const res = entry.jsonPayload?.res;
    if (!res || typeof res.statusCode !== 'number' || typeof entry.timestamp !== 'string') continue;
    const method = typeof res.method === 'string' ? res.method : null;
    if (!method) continue;
    const unmatched = res.route === null || res.route === undefined;
    let call: string;
    if (!unmatched && typeof res.route === 'string') call = `${method} ${res.route}`;
    else if (unmatched && typeof res.path === 'string') call = `${method} ${maskPath(res.path)}`;
    else continue;
    const took = entry.jsonPayload?.responseTime;
    rows.push({
      time: entry.timestamp,
      call,
      status: res.statusCode,
      tookMs: typeof took === 'number' && Number.isFinite(took) ? Math.round(took) : null,
      operator: entry.labels?.request_log === 'operator',
      unmatched,
    });
  }
  return rows;
}

export function requestLogReaderOver(
  view: string,
  post: (body: Record<string, unknown>) => Promise<EntriesListReply>,
): RequestLogReader {
  return async (query) => {
    const reply = await post({
      resourceNames: [view],
      filter: requestLogFilter(query),
      orderBy: 'timestamp desc',
      pageSize: REQUEST_LOG_PAGE_SIZE,
      ...(query.pageToken ? { pageToken: query.pageToken } : {}),
    });
    return { rows: rowsFromEntries(reply.entries ?? []), nextPageToken: reply.nextPageToken ?? null };
  };
}

// The reader over Google's API, with the server's own credentials and read-only logging access.
export async function cloudRequestLogReader(view: string): Promise<RequestLogReader> {
  const { GoogleAuth } = await import('google-auth-library');
  const client = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/logging.read'] }).getClient();
  return requestLogReaderOver(view, async (body) => {
    const { data } = await client.request<EntriesListReply>({
      url: 'https://logging.googleapis.com/v2/entries:list',
      method: 'POST',
      data: body,
    });
    return data;
  });
}
