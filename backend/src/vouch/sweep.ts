// Deletes vouch signing keys and spent token and join-pass hashes older than the accepted weeks, and
// weekly vouch counts after four weeks.
import type { Pool, PoolClient } from 'pg';
import { oldestAcceptedEpoch, oldestKeptWeek } from './epoch.js';

type Queryable = Pool | PoolClient;

export interface VouchSweepCounts {
  keys: number;
  spentVouches: number;
  spentPasses: number;
  weeklyCounts: number;
}

// Skips a group that is frozen or under a legal hold, and returns counts only.
export async function sweepExpiredVouchRecords(db: Queryable, now: number = Date.now()): Promise<VouchSweepCounts> {
  const oldestEpoch = oldestAcceptedEpoch(now);
  const oldestWeek = oldestKeptWeek(now);
  const purge = async (table: string, column: string, below: number): Promise<number> => {
    const result = await db.query(
      `delete from ${table} t using initiatives i
        where t.initiative_id = i.id and t.${column} < $1 and not i.frozen and not i.legal_hold`,
      [below],
    );
    return result.rowCount ?? 0;
  };
  return {
    keys: await purge('vouch_keys', 'epoch', oldestEpoch),
    spentVouches: await purge('vouch_spent', 'epoch', oldestEpoch),
    spentPasses: await purge('join_pass_spent', 'epoch', oldestEpoch),
    weeklyCounts: await purge('vouch_lead_weekly', 'week', oldestWeek),
  };
}
