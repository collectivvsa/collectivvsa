// The legal-request tool that checks the legal-request log's hash chain, can print the log's entries, and
// lists exports started and never finished. It exits with an error if the chain is broken.
import { createPool } from '../src/db/pool.js';
import { verifyLawfulAccessLog } from '../src/compliance/verifyLawfulAccessLog.js';
import { findIncompleteExports, listLawfulAccessLog } from '../src/compliance/lawfulAccessLog.js';
import { checkCopies, copyStoreFromEnv } from '../src/compliance/lawfulLogCopies.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can read lawful_access_log.');
    process.exit(1);
    return;
  }

  const pool = createPool(url);
  try {
    const result = await verifyLawfulAccessLog(pool);
    console.log(`lawful_access_log: ${result.total} rows (${result.chained} chained, ${result.preChain} pre-chain).`);
    if (result.preChain > 0) {
      console.warn(
        `WARNING: ${result.preChain} leading row(s) carry no hash (pre-chain). Post-launch this should be 0 -- investigate any null-hash row before trusting "INTACT".`,
      );
    }
    if (result.ok) {
      console.log('Chain INTACT -- no tampering detected.');
      if (hasFlag('show')) {
        const only = arg('initiative');
        const entries = await listLawfulAccessLog(pool, only);
        console.log(`\nEntries${only ? ` for ${only}` : ''} (${entries.length}), oldest first:`);
        for (const e of entries) {
          const attempt = e.attemptId ? `  attempt=${e.attemptId.slice(0, 8)}` : '';
          console.log(`  #${e.seq}  ${e.createdAt.toISOString()}  ${e.action.padEnd(14)} ${e.initiativeId}  case=${e.caseRef}  by=${e.runBy}${attempt}`);
        }
      }
    } else {
      console.error(`Chain BROKEN at seq ${result.brokenAt?.seq}: ${result.brokenAt?.reason}`);
      process.exit(1);
    }

    const incomplete = await findIncompleteExports(pool);
    if (incomplete.length > 0) {
      console.warn(`\nWARNING: ${incomplete.length} incomplete export attempt(s) (recorded but never completed -- likely crashed):`);
      for (const e of incomplete) {
        console.warn(
          `  - initiative=${e.initiativeId} case=${e.caseRef} by=${e.runBy} at=${e.generatedAt} attempt=${e.attemptId ?? 'legacy'} (seq ${e.seq})` +
            (e.staged
              ? '  [STAGED: decrypted bytes were written to a ".staging" path and never renamed -- locate and secure them]'
              : '  [nothing was written -- safe to re-run]'),
        );
      }
      console.warn('Investigate each: secure/remove any leftover ".staging" or final artifact and confirm chain of custody.');
    } else {
      console.log('No incomplete export attempts.');
    }

    // The log against its copies outside the database. A rewritten entry, or a copy whose entry is gone,
    // fails the check; an entry not copied yet is a warning.
    const store = await copyStoreFromEnv();
    if (!store) {
      console.warn('\nWARNING: no copy store is set (LAWFUL_LOG_COPY_BUCKET), so the log was NOT compared with its copies.');
      if (process.env.NODE_ENV === 'production' || process.env.CLOUD_RUN_JOB) process.exitCode = 1;
    } else {
      const copies = await checkCopies(pool, store);
      if (copies.rewritten.length > 0 || copies.missingFromLog.length > 0) {
        console.error(
          `\nCOPIES DISAGREE WITH THE LOG -- entries changed after they were copied: ${JSON.stringify(copies.rewritten)}; `
            + `copies of entries the log no longer has: ${JSON.stringify(copies.missingFromLog)}.`,
        );
        process.exitCode = 1;
      } else {
        console.log('\nCopies AGREE with the log -- no entry rewritten or removed since it was copied.');
      }
      if (copies.notCopied.length > 0) {
        console.warn(`WARNING: ${copies.notCopied.length} entr${copies.notCopied.length === 1 ? 'y has' : 'ies have'} no copy yet `
          + `(${JSON.stringify(copies.notCopied)}). Run copy-lawful-access-log.`);
      }
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
