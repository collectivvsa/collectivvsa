// The legal-request tool that lists every active legal hold, one per group and case, with its review
// date. It changes nothing.
import { createPool } from '../src/db/pool.js';
import { listActiveLegalHolds } from '../src/compliance/legalHold.js';

async function main(): Promise<void> {
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can read initiatives + lawful_access_log.');
    process.exit(1);
    return;
  }

  const pool = createPool(url);
  try {
    const holds = await listActiveLegalHolds(pool);
    if (holds.length === 0) {
      console.log('No active legal holds.');
      return;
    }
    const overdue = holds.filter((h) => h.overdue).length;
    console.log(`\nActive legal holds (${holds.length}${overdue ? `, ${overdue} OVERDUE` : ''}):`);
    for (const h of holds) {
      const expires = h.expiresAt ? h.expiresAt.toISOString() : 'none';
      const placed = h.placedAt ? h.placedAt.toISOString() : 'unknown';
      const flag = h.overdue ? '  <-- OVERDUE: review (renew or release)' : '';
      console.log(`  ${h.initiativeId}  case=${h.caseRef ?? '?'}  placed=${placed}  expires=${expires}  renewals=${h.renewals}${flag}`);
    }
    console.log('\nRenew:   npm run freeze-initiative -- --code=<id> --case=<ref> --by=<name> --renew --confirm');
    console.log('Release: npm run freeze-initiative -- --code=<id> --case=<ref> --by=<name> --unfreeze --confirm  (needs two approvers)');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
