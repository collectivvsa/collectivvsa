import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export async function bumpMetricCounter(client: Queryable, dimension: string, key: string, delta: number): Promise<void> {
  await client.query(
    `insert into initiative_metric_counters (dimension, key, count) values ($1, $2, $3)
     on conflict (dimension, key) do update set count = initiative_metric_counters.count + $3`,
    [dimension, key, delta],
  );
}
