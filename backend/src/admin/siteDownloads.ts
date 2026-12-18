// Reads how much the website sent, summed per hour, from Google's own count of bytes each hosting site
// serves. Never finer than the hour: the hour in progress is read as one window from its start to now.

import type { HostingSite } from '../config.js';

export interface SiteDownloadHour {
  hour: string;
  bytes: number;
  partial: boolean;
}

export type SiteDownloadsReader = (now?: Date) => Promise<SiteDownloadHour[]>;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function siteDownloadsQueries(source: HostingSite, now: Date): URLSearchParams[] {
  const hourStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
  const base = (start: Date, end: Date, periodSeconds: number) =>
    new URLSearchParams({
      filter: `metric.type = "firebasehosting.googleapis.com/network/sent_bytes_count" AND resource.labels.site_name = "${source.site}"`,
      'interval.startTime': start.toISOString(),
      'interval.endTime': end.toISOString(),
      'aggregation.alignmentPeriod': `${periodSeconds}s`,
      'aggregation.perSeriesAligner': 'ALIGN_SUM',
    });
  const windows = [base(new Date(hourStart.getTime() - WEEK_MS), hourStart, 3600)];
  const soFar = Math.floor((now.getTime() - hourStart.getTime()) / 1000);
  if (soFar >= 60) windows.push(base(hourStart, new Date(hourStart.getTime() + soFar * 1000), soFar));
  return windows;
}

export interface TimeSeriesReply {
  timeSeries?: Array<{ points?: Array<{ interval?: { startTime?: string }; value?: { int64Value?: string | number } }> }>;
}

// Adds up a site's domains for each hour. A domain is its own series in Google's reply.
export function hoursFromReply(reply: TimeSeriesReply, partial: boolean): SiteDownloadHour[] {
  const byHour = new Map<string, number>();
  for (const series of reply.timeSeries ?? []) {
    for (const point of series.points ?? []) {
      const start = point.interval?.startTime;
      const bytes = Number(point.value?.int64Value ?? 0);
      if (!start || !Number.isFinite(bytes)) continue;
      const hour = new Date(Math.floor(Date.parse(start) / HOUR_MS) * HOUR_MS).toISOString();
      byHour.set(hour, (byHour.get(hour) ?? 0) + bytes);
    }
  }
  return [...byHour.entries()].map(([hour, bytes]) => ({ hour, bytes, partial }));
}

export function siteDownloadsReaderOver(
  source: HostingSite,
  get: (project: string, params: URLSearchParams) => Promise<TimeSeriesReply>,
): SiteDownloadsReader {
  return async (now = new Date()) => {
    const [whole, soFar] = siteDownloadsQueries(source, now);
    const hours = hoursFromReply(await get(source.project, whole!), false);
    if (soFar) hours.push(...hoursFromReply(await get(source.project, soFar), true));
    return hours.filter((h) => h.bytes > 0).sort((a, b) => b.hour.localeCompare(a.hour));
  };
}

// The reader over Google's API, with the server's own credentials and read-only Monitoring access.
export async function cloudSiteDownloadsReader(source: HostingSite): Promise<SiteDownloadsReader> {
  const { GoogleAuth } = await import('google-auth-library');
  const client = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/monitoring.read'] }).getClient();
  return siteDownloadsReaderOver(source, async (project, params) => {
    const { data } = await client.request<TimeSeriesReply>({
      url: `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project)}/timeSeries?${params.toString()}`,
    });
    return data;
  });
}
