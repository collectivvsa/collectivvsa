// The ads-support page's counter: a request carrying only an event's name and no access token. Also the
// operators' totals and their revenue entries.
import { apiFetch, type Fetcher } from './client';

export type AdsEvent = 'warning_shown' | 'consented' | 'declined' | 'ad_session';

export function recordAdsEvent(event: AdsEvent): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/ads/event', { body: { event } });
}

export interface AdsFunnel {
  warningShown: number;
  consented: number;
  declined: number;
  adSession: number;
}

export interface AdsRevenueRow {
  day: string;
  revenueCents: number;
  impressions: number | null;
  note: string | null;
}

export interface AdsMetrics {
  days: number;
  funnel: AdsFunnel;
  revenue: AdsRevenueRow[];
  revenueTotalCents: number;
}

export function fetchAdsMetrics(fetcher: Fetcher): Promise<AdsMetrics> {
  return fetcher('/admin/ads');
}

export function setAdsRevenue(
  fetcher: Fetcher,
  input: { day: string; revenueCents: number; impressions: number | null; note: string | null },
): Promise<{ ok: true }> {
  return fetcher('/admin/ads/revenue', { body: input });
}
