// Counters for the ad page of the support section: a count per day and event, and the revenue an
// operator enters per day. Neither is linked to a group or member.
import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool | PoolClient, 'query'>;

export const ADS_EVENTS = ['warning_shown', 'consented', 'declined', 'ad_session'] as const;
export type AdsEvent = (typeof ADS_EVENTS)[number];

// Event counts are kept for 180 days, after which the closing process deletes them. Revenue rows are
// not deleted.
export const ADS_EVENTS_RETENTION_DAYS = 180;

export async function purgeExpiredAdsEvents(
  client: Queryable,
  retentionDays: number,
): Promise<number> {
  const { rowCount } = await client.query(
    `delete from ads_events_daily where day < current_date - $1::int`,
    [retentionDays],
  );
  return rowCount ?? 0;
}

// Adds one to today's count for an event. Nothing about who sent it is stored here.
export async function recordAdsEvent(client: Queryable, event: AdsEvent): Promise<void> {
  await client.query(
    `insert into ads_events_daily (day, event, event_count) values (current_date, $1, 1)
     on conflict (day, event) do update set event_count = ads_events_daily.event_count + 1`,
    [event],
  );
}

export interface AdsFunnel {
  warningShown: number;
  consented: number;
  declined: number;
  adSession: number;
}

export async function getAdsFunnel(client: Queryable, days: number): Promise<AdsFunnel> {
  const { rows } = await client.query<{ event: string; total: string }>(
    `select event, sum(event_count)::bigint as total from ads_events_daily
     where day > current_date - $1::int group by event`,
    [days],
  );
  const by = new Map(rows.map((r) => [r.event, Number(r.total)]));
  return {
    warningShown: by.get('warning_shown') ?? 0,
    consented: by.get('consented') ?? 0,
    declined: by.get('declined') ?? 0,
    adSession: by.get('ad_session') ?? 0,
  };
}

export interface AdsRevenueRow {
  day: string;
  revenueCents: number;
  impressions: number | null;
  note: string | null;
}

export async function getAdsRevenue(client: Queryable, days: number): Promise<AdsRevenueRow[]> {
  const { rows } = await client.query<{
    day: string;
    revenue_cents: string;
    impressions: string | null;
    note: string | null;
  }>(
    `select to_char(day, 'YYYY-MM-DD') as day, revenue_cents, impressions, note from ads_revenue_daily
     where day > current_date - $1::int order by day desc`,
    [days],
  );
  return rows.map((r) => ({
    day: r.day,
    revenueCents: Number(r.revenue_cents),
    impressions: r.impressions === null ? null : Number(r.impressions),
    note: r.note,
  }));
}

export interface SetAdsRevenueInput {
  day: string;
  revenueCents: number;
  impressions: number | null;
  note: string | null;
  adminId: string;
}

// Saves one day's revenue, with the account ID of the operator who entered it.
export async function setAdsRevenue(client: Queryable, input: SetAdsRevenueInput): Promise<void> {
  await client.query(
    `insert into ads_revenue_daily (day, revenue_cents, impressions, note, updated_by, updated_at)
     values ($1::date, $2, $3, $4, $5, now())
     on conflict (day) do update set
       revenue_cents = excluded.revenue_cents,
       impressions = excluded.impressions,
       note = excluded.note,
       updated_by = excluded.updated_by,
       updated_at = now()`,
    [input.day, input.revenueCents, input.impressions, input.note, input.adminId],
  );
}
