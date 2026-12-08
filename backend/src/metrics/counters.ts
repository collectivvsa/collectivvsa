// Running totals across all groups, by dimension and key (such as sign-in method or industry), with no
// group, member or content. A group's closing does not lower them. Each change is made inside the
// caller's transaction, so a write that is rolled back does not count.
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export async function bumpMetricCounter(client: Queryable, dimension: string, key: string, delta: number): Promise<void> {
  await client.query(
    `insert into initiative_metric_counters (dimension, key, count) values ($1, $2, $3)
     on conflict (dimension, key) do update set count = initiative_metric_counters.count + $3`,
    [dimension, key, delta],
  );
}
