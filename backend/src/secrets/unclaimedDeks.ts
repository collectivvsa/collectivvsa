// The cleanup list for group keys created before their group is saved. A key that no group claims, for
// example after a failed creation, is destroyed by the closing process after an hour or more.
import type { Pool, PoolClient } from 'pg';
import type { CloseWorkerKeyManager } from './keyManager.js';

export const UNCLAIMED_DEK_GRACE_MS = 60 * 60 * 1000;

// Adds keys to the cleanup list.
export async function noteUnclaimedDeks(db: Pool | PoolClient, dekRefs: string[]): Promise<void> {
  if (dekRefs.length === 0) return;
  await db.query(
    `insert into unclaimed_deks (dek_ref) select unnest($1::text[]) on conflict do nothing`,
    [dekRefs],
  );
}

export class DeksAlreadyReclaimedError extends Error {
  constructor() {
    super('unclaimed DEKs were reclaimed by the close worker mid-creation');
    this.name = 'DeksAlreadyReclaimedError';
  }
}

// Takes a group's keys off the list in the same transaction that saves the group. If the cleanup has
// already claimed them, saving the group fails instead.
export async function claimDeks(client: PoolClient, dekRefs: string[]): Promise<void> {
  if (dekRefs.length === 0) return;
  const { rowCount } = await client.query(
    'delete from unclaimed_deks where dek_ref = any($1::text[]) and claimed_at is null',
    [dekRefs],
  );
  if ((rowCount ?? 0) !== dekRefs.length) throw new DeksAlreadyReclaimedError();
}

// Destroys the listed keys that are past the waiting time and belong to no group, then takes them off the
// list. A key that cannot be destroyed stays listed for the next run.
export async function reconcileUnclaimedDeks(
  db: Pool,
  km: CloseWorkerKeyManager,
  olderThanMs: number,
): Promise<{ destroyed: number; failed: number }> {
  const { rows } = await db.query<{ dek_ref: string }>(
    `update unclaimed_deks u set claimed_at = now()
      where (u.claimed_at is not null
             or (u.created_at < now() - make_interval(secs => $1)
                 and not exists (
                   select 1 from initiatives i
                    where i.content_dek_ref = u.dek_ref or i.contact_dek_ref = u.dek_ref
                 )))
      returning u.dek_ref`,
    [Math.floor(olderThanMs / 1000)],
  );
  let destroyed = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await km.destroyDek(row.dek_ref);
      await db.query('delete from unclaimed_deks where dek_ref = $1', [row.dek_ref]);
      destroyed += 1;
    } catch {
      failed += 1;
    }
  }
  return { destroyed, failed };
}
