// The structure test: an action the group sets out to do, with a target share of the workforce. Each
// member answers privately whether they are in, then whether they did it, and everyone sees only the two
// totals.
import { countingCutoff, type NoShortcutsKeyManager, type Queryable } from './common.js';

export const MAX_TEST_ACTION = 200;
export const MAX_TEST_HORIZON_MS = 90 * 24 * 60 * 60 * 1000;

export interface MajorityTestState {
  action: string;
  actionSealed?: true;
  date: string;
  targetPct: number;
  workforceSize: number;
  startedAt: string;
}

export async function readMajorityTest(client: Queryable, km: Pick<NoShortcutsKeyManager, 'unwrapDek'>, initiativeId: string): Promise<MajorityTestState | null> {
  const { rows } = await client.query<{ content_dek_ref: string; majority_test_enc: Buffer | null }>(
    'select content_dek_ref, majority_test_enc from initiatives where id = $1',
    [initiativeId],
  );
  const row = rows[0];
  if (!row?.majority_test_enc) return null;
  try {
    const parsed = JSON.parse(await km.unwrapDek(row.content_dek_ref, row.majority_test_enc)) as MajorityTestState;
    return parsed && typeof parsed.action === 'string' && typeof parsed.date === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function publicTest(state: MajorityTestState | null) {
  return state
    ? {
        action: state.action,
        ...(state.actionSealed ? { actionSealed: true as const } : {}),
        date: state.date,
        targetPct: state.targetPct,
        workforceSize: state.workforceSize,
      }
    : null;
}

// The two totals as of the last boundary: an answer counts from the boundary after it was given.
export async function countTest(client: Queryable, initiativeId: string, windowMs: number): Promise<{ committed: number; tookPart: number }> {
  const cutoff = countingCutoff(windowMs);
  const { rows } = await client.query<{ committed: string; took_part: string }>(
    `select count(*) filter (where committed_from <= $2) as committed, count(*) filter (where took_part_from <= $2) as took_part
       from test_commitments where initiative_id = $1`,
    [initiativeId, cutoff],
  );
  return { committed: Number(rows[0]?.committed ?? 0), tookPart: Number(rows[0]?.took_part ?? 0) };
}

// When the test ends, every answer is counted, since nothing can be timed any more.
export async function finalTestTotals(client: Queryable, initiativeId: string): Promise<{ committed: number; tookPart: number }> {
  const { rows } = await client.query<{ committed: string; took_part: string }>(
    `select count(committed_from) as committed, count(took_part_from) as took_part from test_commitments where initiative_id = $1`,
    [initiativeId],
  );
  return { committed: Number(rows[0]?.committed ?? 0), tookPart: Number(rows[0]?.took_part ?? 0) };
}
