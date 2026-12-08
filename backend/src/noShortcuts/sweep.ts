// Deletes each week's count of organizing conversations after four weeks, and each nomination 30 days
// after it was made.
import type { Pool, PoolClient } from 'pg';
import { oldestKeptWeek } from '../vouch/epoch.js';

type Queryable = Pool | PoolClient;

export interface NoShortcutsSweepCounts {
  conversationWeeks: number;
  nominations: number;
}

// Skips a group that is frozen or under a legal hold, and returns counts only.
export async function sweepExpiredNoShortcutsRecords(db: Queryable, now: number = Date.now()): Promise<NoShortcutsSweepCounts> {
  const weeks = await db.query(
    `delete from organizing_conversations_weekly t using initiatives i
      where t.initiative_id = i.id and t.week < $1 and not i.frozen and not i.legal_hold`,
    [oldestKeptWeek(now)],
  );
  const nominations = await db.query(
    `delete from trust_nominations t using initiatives i
      where t.initiative_id = i.id and t.expires_at < $1 and not i.frozen and not i.legal_hold`,
    [new Date(now)],
  );
  return { conversationWeeks: weeks.rowCount ?? 0, nominations: nominations.rowCount ?? 0 };
}
