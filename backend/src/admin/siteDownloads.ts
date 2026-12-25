// Reads how much the website sent, summed per hour, from Google's own count of bytes each hosting site
// serves. Never finer than the hour: the hour in progress is asked for as a whole hour too.

import type { HostingSite } from '../config.js';

export interface SiteDownloadHour {
  hour: string;
  bytes: number;
  partial: boolean;
}

export type SiteDownloadsReader = (now?: Date) => Promise<SiteDownloadHour[]>;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const startOfHour = (at: Date): number => Math.floor(at.getTime() / HOUR_MS) * HOUR_MS;

export function siteDownloadsQuery(source: HostingSite, now: Date, since?: number): URLSearchParams {
  const running = startOfHour(now);
  const end = running + HOUR_MS;
  const start = since ?? running - WEEK_MS;
  return new URLSearchParams({
    filter: `metric.type = "firebasehosting.googleapis.com/network/sent_bytes_count" AND resource.labels.site_name = "${source.site}"`,
    'interval.startTime': new Date(start).toISOString(),
    'interval.endTime': new Date(end).toISOString(),
    'aggregation.alignmentPeriod': `${(since === undefined ? HOUR_MS : end - start) / 1000}s`,
    'aggregation.perSeriesAligner': 'ALIGN_SUM',
  });
}

interface DownloadPoint {
  interval?: { startTime?: string };
  value?: { int64Value?: string | number };
}

export interface TimeSeriesReply {
  timeSeries?: Array<{ resource?: { labels?: { domain_name?: string } }; points?: DownloadPoint[] }>;
}

type DownloadSeries = NonNullable<TimeSeriesReply['timeSeries']>[number];

const startOf = (point: DownloadPoint): number => Date.parse(point.interval?.startTime ?? '');

const newestHour = (series: DownloadSeries): number => Math.max(...(series.points ?? []).map(startOf).filter(Number.isFinite));

// Adds up a site's domains for each hour. A domain is its own series in Google's reply.
export function hoursFromReply(reply: TimeSeriesReply, now: Date): SiteDownloadHour[] {
  const byHour = new Map<number, number>();
  for (const series of reply.timeSeries ?? []) {
    for (const point of series.points ?? []) {
      const start = point.interval?.startTime;
      const bytes = Number(point.value?.int64Value ?? 0);
      if (!start || !Number.isFinite(bytes)) continue;
      const hour = startOfHour(new Date(start));
      byHour.set(hour, (byHour.get(hour) ?? 0) + bytes);
    }
  }
  const running = startOfHour(now);
  return [...byHour.entries()].map(([hour, bytes]) => ({ hour: new Date(hour).toISOString(), bytes, partial: hour === running }));
}

async function settleNewest(reply: TimeSeriesReply, now: Date, ask: (since: number) => Promise<TimeSeriesReply>): Promise<TimeSeriesReply> {
  const running = startOfHour(now);
  const unsettled = new Set((reply.timeSeries ?? []).map(newestHour).filter((h) => Number.isFinite(h) && h < running));
  const settled = new Map<number, TimeSeriesReply>();
  for (const hour of unsettled) settled.set(hour, await ask(hour));
  return {
    timeSeries: (reply.timeSeries ?? []).map((series) => {
      const hour = newestHour(series);
      const domain = series.resource?.labels?.domain_name;
      const asked = settled.get(hour)?.timeSeries?.find((s) => s.resource?.labels?.domain_name === domain);
      const again = asked?.points?.find((p) => startOf(p) === hour);
      return again ? { ...series, points: [again, ...(series.points ?? []).filter((p) => startOf(p) !== hour)] } : series;
    }),
  };
}

export function siteDownloadsReaderOver(
  source: HostingSite,
  get: (project: string, params: URLSearchParams) => Promise<TimeSeriesReply>,
): SiteDownloadsReader {
  return async (now = new Date()) => {
    const reply = await get(source.project, siteDownloadsQuery(source, now));
    const settled = await settleNewest(reply, now, (since) => get(source.project, siteDownloadsQuery(source, now, since)));
    return hoursFromReply(settled, now)
      .filter((h) => h.bytes > 0)
      .sort((a, b) => b.hour.localeCompare(a.hour));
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
