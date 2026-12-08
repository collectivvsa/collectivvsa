// The legal-request tool that lists approvers or revokes one. A revoked approver's row is kept, their
// secret stops working and their unused approvals stop counting.
import { createPool } from '../src/db/pool.js';
import { revokeApprover, listApprovers, countActiveApprovers } from '../src/compliance/approvers.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const id = arg('id');
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can update compliance_approvers.');
    process.exit(1);
    return;
  }

  const pool = createPool(url);
  try {
    if (!id) {
      const approvers = await listApprovers(pool);
      console.log(`\nApprovers (${approvers.length}):`);
      for (const a of approvers) {
        const status = a.revokedAt ? `revoked ${a.revokedAt.toISOString()}` : 'ACTIVE';
        console.log(`  ${a.id}  [${status}]  "${a.label}"  (added ${a.addedAt.toISOString()}${a.addedBy ? ` by ${a.addedBy}` : ''})`);
      }
      console.log('\nTo revoke: npm run compliance-approver-revoke -- --id=<id>');
      return;
    }
    const ok = await revokeApprover(pool, id);
    if (!ok) {
      console.error(`No active approver ${id} (already revoked, or unknown id).`);
      process.exit(1);
      return;
    }
    const active = await countActiveApprovers(pool);
    console.log(`Revoked approver ${id}. Active approvers now: ${active}.`);
    if (active < 3) {
      console.log(`NOTE: only ${active} active approver(s). Enroll a replacement (compliance-approver-add) to keep >=3.`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
