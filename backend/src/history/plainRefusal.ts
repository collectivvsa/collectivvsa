// Whether a group's history is marked sealed. From then on, routes that take members' words refuse the
// plain form and take them only sealed.
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export const PLAIN_FORM_REFUSED = 'update_required';

export async function plainFormRefused(db: Queryable, initiativeId: string): Promise<boolean> {
  const { rows } = await db.query<{ at: Date | null }>('select history_sealed_at as at from initiatives where id = $1', [initiativeId]);
  return rows[0]?.at != null;
}
