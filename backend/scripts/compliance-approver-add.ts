// The legal-request tool that enrolls an approver and, if asked, links them to an operator console
// account, which then loses the rest of the console. In a cloud job it refuses to generate the secret, so
// no secret is printed to the logs.
import { createPool } from '../src/db/pool.js';
import {
  enrollApprover,
  countActiveApprovers,
  linkApproverToAccount,
  assertAccountCanTakeApprover,
} from '../src/compliance/approvers.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const label = arg('label');
  const by = arg('by') ?? null;
  if (!label) {
    console.error('Usage: npm run compliance-approver-add -- --label="<name / role>" [--by=<your-name>]');
    process.exit(1);
    return;
  }
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can write compliance_approvers.');
    process.exit(1);
    return;
  }

  const ON_CLOUD_RUN = process.env.K_SERVICE !== undefined || process.env.CLOUD_RUN_JOB !== undefined;
  const suppliedSecret = process.env.APPROVER_ENROL_SECRET;
  if (ON_CLOUD_RUN && !suppliedSecret) {
    console.error(
      'Refusing to generate an approver secret on Cloud Run: stdout here is Cloud Logging, and a printed\n'
      + 'secret plus the id beside it is one of the two approvals an export needs.\n'
      + 'Generate one locally, put it in a secret, mount it as APPROVER_ENROL_SECRET, and destroy that\n'
      + 'secret version afterwards -- see docs/commands.md. Exits 1 so the Job fails loudly.',
    );
    process.exit(1);
    return;
  }
  if (suppliedSecret !== undefined && suppliedSecret.length < 32) {
    console.error('APPROVER_ENROL_SECRET must be at least 32 characters (the generated one is 24 random bytes, base64url).');
    process.exit(1);
    return;
  }

  const adminUsername = arg('admin-username');
  const confirmed = hasFlag('confirm');
  if (adminUsername && !confirmed) {
    console.log('\nWould enrol an approver and attach it to an existing account:');
    console.log(`  label:   ${label}`);
    console.log(`  account: ${adminUsername}`);
    console.log('\nTHIS DEMOTES THAT ACCOUNT. Its role moves to "approver", so it loses the operator');
    console.log('console: reports, support threads, broadcasts, moderation. An approver who is also an');
    console.log('operator would be one person holding both halves of a two-person control.');
    console.log('\nRe-run with --confirm to do it.');
    return;
  }

  const pool = createPool(url);
  try {
    if (adminUsername) await assertAccountCanTakeApprover(pool, adminUsername);

    const { id, secret } = await enrollApprover(pool, label, by, suppliedSecret);
    const active = await countActiveApprovers(pool);
    console.log('\nApprover enrolled.');
    console.log(`  id:     ${id}   <-- the approver needs this too (they pass it as --approver-id)`);
    console.log(`  label:  ${label}`);
    if (suppliedSecret === undefined) {
      console.log(`  secret: ${secret}   <-- shown ONCE. Give it to this approver to store securely (only its hash is kept).`);
    } else {
      console.log('  secret: (the one you supplied in APPROVER_ENROL_SECRET, not printed)');
    }
    console.log('\nThey approve an action with (id + secret both come from here):');
    console.log('  COMPLIANCE_APPROVER_SECRET=<secret> npm run approve-legal-action -- --approver-id=<id> --action=<export|unfreeze|confirm-identity> --target=<initiativeId> --case=<ref>');
    if (adminUsername) {
      await linkApproverToAccount(pool, { approverId: id, adminUsername });
      console.log(`\n  account: ${adminUsername}   <-- they sign in at /admin with this, and authorise there`);
      console.log('  That account is now an APPROVER and no longer reaches the operator console.');
      console.log('  The secret above is only needed for the command-line path; the web path uses the sign-in.');
    }
    if (active < 3) {
      console.log(`\nNOTE: only ${active} active approver(s). Keep >=3 so losing one can't block the 2-of-N export / legal-unfreeze.`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
