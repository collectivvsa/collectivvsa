// Counts what signed-in members and organizers call, per hour, by method, route pattern and answer class,
// for the operator console. Nothing finer than the hour is kept, and each hour's counts expire in 8 days.
import type { Redis } from 'ioredis';

export const REQUEST_HOURS_TTL_SECONDS = 8 * 24 * 60 * 60;
export const REQUEST_HOURS_FLUSH_MS = 60_000;

export function hourOf(at: Date): string {
  return at.toISOString().slice(0, 13);
}

export const requestHoursKey = (hour: string): string => `request-hours:${hour}`;

export interface RequestHourRow {
  call: string;
  answer: string;
  count: number;
}

export interface RequestHour {
  hour: string;
  rows: RequestHourRow[];
}

export interface RequestHours {
  record(method: string, route: string, statusCode: number, at?: Date): void;
  flush(): Promise<void>;
  start(): void;
  stop(): void;
}

// Adds calls up in memory and writes them to Redis once a minute, one hash per hour.
export function createRequestHours(redis: Redis): RequestHours {
  let pending = new Map<string, Map<string, number>>();
  let timer: NodeJS.Timeout | null = null;

  const self: RequestHours = {
    record(method, route, statusCode, at = new Date()) {
      const hour = hourOf(at);
      const field = `${method} ${route} ${Math.floor(statusCode / 100)}xx`;
      let fields = pending.get(hour);
      if (!fields) pending.set(hour, (fields = new Map()));
      fields.set(field, (fields.get(field) ?? 0) + 1);
    },
    async flush() {
      if (pending.size === 0) return;
      const batch = pending;
      pending = new Map();
      const multi = redis.multi();
      for (const [hour, fields] of batch) {
        const key = requestHoursKey(hour);
        for (const [field, count] of fields) multi.hincrby(key, field, count);
        multi.expire(key, REQUEST_HOURS_TTL_SECONDS);
      }
      try {
        await multi.exec();
      } catch (err) {
        for (const [hour, fields] of batch) {
          let into = pending.get(hour);
          if (!into) pending.set(hour, (into = new Map()));
          for (const [field, count] of fields) into.set(field, (into.get(field) ?? 0) + count);
        }
        throw err;
      }
    },
    start() {
      if (timer) return;
      timer = setInterval(() => {
        self.flush().catch(() => undefined);
      }, REQUEST_HOURS_FLUSH_MS);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
  return self;
}

// Reads the hourly counts for a span of hours, newest first, leaving out hours with no calls.
export async function readRequestHours(redis: Redis, from: Date, to: Date): Promise<RequestHour[]> {
  const hourStart = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
  const first = hourStart(from);
  const hours: string[] = [];
  for (let t = hourStart(to); t >= first && hours.length < 8 * 24; t -= 3_600_000) hours.push(hourOf(new Date(t)));
  if (hours.length === 0) return [];
  const pipeline = redis.pipeline();
  for (const hour of hours) pipeline.hgetall(requestHoursKey(hour));
  const results = (await pipeline.exec()) ?? [];
  const out: RequestHour[] = [];
  hours.forEach((hour, i) => {
    const fields = (results[i]?.[1] ?? {}) as Record<string, string>;
    const rows = Object.entries(fields)
      .map(([field, count]) => {
        const sep = field.lastIndexOf(' ');
        return { call: field.slice(0, sep), answer: field.slice(sep + 1), count: Number(count) };
      })
      .filter((r) => Number.isFinite(r.count) && r.count > 0)
      .sort((a, b) => b.count - a.count || a.call.localeCompare(b.call));
    if (rows.length > 0) out.push({ hour: `${hour}:00:00.000Z`, rows });
  });
  return out;
}
