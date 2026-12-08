// The legal-request tool that checks whether a member joined a group with an identifier a legal request
// names. The identifier is read from the environment, never the command line, and the legal-request log
// records the case and the answers, never the identifier.
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { copyAfterAction, requireCopyStore } from '../src/compliance/lawfulLogCopies.js';
import { createComplianceKeyManager } from '../src/secrets/keyManagerFactory.js';
import { confirmCandidateIdentity, type IdentifierType } from '../src/compliance/confirmIdentity.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const type = arg('type') as IdentifierType | undefined;
  const target = arg('target');
  const caseRef = arg('case');
  const runBy = arg('by');
  const value = process.env.CONFIRM_CANDIDATE;
  const confirmed = hasFlag('confirm');

  if ((type !== 'email' && type !== 'sub' && type !== 'username') || !target || !caseRef || !runBy) {
    console.error('Usage: CONFIRM_CANDIDATE=<email-sub-or-username> npm run confirm-identity -- --type=<email|sub|username> --target=<initiativeId> --case=<ref> --by=<name> --confirm');
    console.error('Two approvers must have run approve-legal-action --action=confirm-identity for this target+case (CONF-1). Logged action.');
    process.exit(1);
    return;
  }
  if (!value) {
    console.error('Set CONFIRM_CANDIDATE (the email, SSO subject or username to test) in the environment -- not as a CLI flag.');
    process.exit(1);
    return;
  }
  if (!confirmed) {
    console.error('Refusing without --confirm. This is a logged, dual-control lawful-access action.');
    process.exit(1);
    return;
  }

  const config = loadConfig('compliance');
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection.');
    process.exit(1);
    return;
  }

  const copyStore = await requireCopyStore();
  const pool = createPool(url);
  const keyManager = await createComplianceKeyManager(pool, config);
  const generatedAt = new Date().toISOString();
  try {
    const { matched, confirmedMembership, approvedBy } = await confirmCandidateIdentity(pool, keyManager, {
      initiativeId: target,
      value,
      type,
      caseRef,
      runBy,
      generatedAt,
    });
    console.log('\nCandidate-identifier confirmation complete.');
    console.log(`  initiative: ${target}`);
    console.log(`  case:       ${caseRef}`);
    console.log(`  type:       ${type}`);
    console.log(`  approvedBy: ${JSON.stringify(approvedBy)}`);
    console.log(`  RESULT:     ${matched ? (type === 'username' ? 'MATCH -- a member here has this username' : 'MATCH -- a member joined with this identifier') : 'NO MATCH'}`);
    console.log(
      `  CONFIRMED:  ${confirmedMembership
        ? 'YES -- this identifier was used to confirm a membership here (which member is not recorded)'
        : 'NO -- not used to confirm a membership here'}`,
    );
    console.log('\nRecorded in lawful_access_log (case + results only; the candidate is not stored). Handle per docs/lawful-access-and-csam-response.md.');
  } finally {
    await copyAfterAction(pool, copyStore);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
