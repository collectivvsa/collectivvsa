// Deletes the platform-wide usage tallies, which hold counts only, with no group, member or content. It
// refuses while any group exists unless forced, and changes nothing without confirmation.
import { createPool } from '../src/db/pool.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED (owner) connection.');
    console.error('cva_api has no DELETE on initiative_metric_counters and cva_admin has only SELECT.');
    process.exit(1);
    return;
  }

  const dimension = arg('dimension');
  const confirm = hasFlag('confirm');
  const force = hasFlag('force');

  const pool = createPool(url);
  try {
    const { rows: before } = await pool.query<{ dimension: string; key: string; count: string }>(
      dimension
        ? 'select dimension, key, count from initiative_metric_counters where dimension = $1 order by dimension, key'
        : 'select dimension, key, count from initiative_metric_counters order by dimension, key',
      dimension ? [dimension] : [],
    );

    const scope = dimension ? `dimension="${dimension}"` : 'ALL dimensions';
    if (before.length === 0) {
      console.log(`Nothing to reset: no counter rows for ${scope}.`);
      return;
    }

    console.log(`\nCurrent counters (${scope}):`);
    for (const r of before) console.log(`  ${r.dimension}/${r.key} = ${r.count}`);

    const { rows: liveRows } = await pool.query<{ live: string }>('select count(*)::text as live from initiatives');
    const live = Number(liveRows[0]?.live ?? 0);
    if (live > 0 && !force) {
      console.error(`\nREFUSED: ${live} initiative(s) exist.`);
      console.error('Their creation already bumped these counters, so deleting the buckets would make');
      console.error('"Initiatives created since launch" under-report and "Closed or deleted" read zero');
      console.error('however many have closed. This command is meant for an empty platform at launch.');
      console.error('If you mean it anyway, add --force.');
      process.exit(1);
      return;
    }

    if (!confirm) {
      console.log(`\nDry run. Nothing changed. Add --confirm to delete ${before.length} row(s).`);
      return;
    }

    const { rowCount } = await pool.query(
      dimension
        ? 'delete from initiative_metric_counters where dimension = $1'
        : 'delete from initiative_metric_counters',
      dimension ? [dimension] : [],
    );
    console.log(`\nDeleted ${rowCount} counter row(s). "Since launch" now starts from here.`);
    if (live > 0) console.log(`NOTE: --force was used with ${live} live initiative(s); the cumulative totals now understate.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
