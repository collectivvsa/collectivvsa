// The legal-request tool that exports one group under a legal hold. It refuses without confirmation, a
// case reference and a name, decrypts with a key manager that cannot destroy keys, and every run is
// recorded in the legal-request log.
import { basename } from 'node:path';
import { openStagedArchive, assertExportDestinationFree, type OpenStagedArchive, type StagedArchive } from '../src/compliance/publishExportArchive.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { copyAfterAction, requireCopyStore } from '../src/compliance/lawfulLogCopies.js';
import { createComplianceKeyManager } from '../src/secrets/keyManagerFactory.js';
import { exportFrozenInitiative } from '../src/compliance/exportFrozenInitiative.js';
import { findIncompleteExports } from '../src/compliance/lawfulAccessLog.js';
import { finalizeExport } from '../src/compliance/exportFrozenInitiative.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const initiativeId = process.argv[2];
  const caseRef = arg('case');
  const runBy = arg('by');
  const out = arg('out');
  const confirmed = hasFlag('confirm');

  if (!initiativeId || initiativeId.startsWith('--') || !caseRef || !runBy || !out) {
    console.error(
      'Usage: npm run export-initiative -- <initiativeId> --case=<legal-ref> --by=<your-name> --out=<file.json> --confirm',
    );
    console.error('The initiative MUST be under a legal hold (npm run freeze-initiative) first, and TWO approvers must');
    console.error('have run approve-legal-action for this (export, initiative, case) -- CONF-1 dual-control. Logged action.');
    process.exit(1);
    return;
  }
  if (!confirmed) {
    console.error(
      'Refusing without --confirm. This exports identifiable content for legal disclosure and is recorded in lawful_access_log.',
    );
    process.exit(1);
    return;
  }
  try {
    assertExportDestinationFree(out);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
    return;
  }

  const config = loadConfig('compliance');
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can read all columns + the DEK.');
    process.exit(1);
    return;
  }

  const copyStore = await requireCopyStore();
  const pool = createPool(url);
  try {
    // Warns first about earlier exports that were started and never finished.
    const incomplete = await findIncompleteExports(pool);
    if (incomplete.length > 0) {
      console.warn('\nWARNING: incomplete prior export attempt(s) in lawful_access_log (recorded but never completed -- likely crashed):');
      for (const e of incomplete) {
        console.warn(
          `  - initiative=${e.initiativeId} case=${e.caseRef} by=${e.runBy} at=${e.generatedAt} attempt=${e.attemptId ?? 'legacy'} (seq ${e.seq})` +
            (e.staged
              ? '  [STAGED: decrypted bytes were written to a ".staging" path and never renamed -- locate and secure them]'
              : '  [nothing was written -- safe to re-run]'),
        );
      }
      console.warn('Investigate each: secure/remove any leftover ".staging" or final artifact and confirm chain of custody.\n');
    }
  } catch (err) {
    console.warn('Could not check for incomplete prior exports:', (err as Error).message);
  }
  const keyManager = await createComplianceKeyManager(pool, config);
  const generatedAt = new Date().toISOString();
  let staged: StagedArchive | undefined;
  let open: OpenStagedArchive | undefined;
  let attachmentCount = 0;
  let committed = false;
  try {
    // Attachments and the payload go to a temporary path as they are decrypted. Once the export is
    // recorded as staged, the files are moved into place and the move is recorded too.
    open = openStagedArchive(out);
    const { manifest } = await exportFrozenInitiative(
      pool,
      keyManager,
      { initiativeId, caseRef, runBy, generatedAt, outFileName: basename(out) },
      (bundle) => {
        staged = open!.complete({ manifest: bundle.manifest });
      },
      (attachment) => {
        attachmentCount += 1;
        open!.writeAttachment(attachment);
      },
      (chunk) => open!.payloadSink(chunk),
    );
    committed = true;
    const finalAttachments = staged!.finalize().attachmentsDir;
    await finalizeExport(pool, { initiativeId, caseRef, runBy, generatedAt, manifest });
    console.log('\nLawful-access export complete.');
    console.log(`  initiative: ${initiativeId}`);
    console.log(`  case:       ${caseRef}`);
    console.log(`  by:         ${runBy}`);
    console.log(`  written:    ${out}`);
    console.log(`  attemptId:  ${manifest.attemptId}  (also on the lawful_access_log pending + completion rows)`);
    console.log(`  payloadSha256:  ${manifest.payloadSha256}`);
    console.log(`  archiveSha256:  ${manifest.archiveSha256}  (anchored in lawful_access_log)`);
    console.log(`  approvedBy: ${JSON.stringify(manifest.approvedBy)}`);
    console.log(`  counts:     ${JSON.stringify(manifest.counts)}`);
    if (attachmentCount) console.log(`  attachments: ${attachmentCount} companion file(s) under ${finalAttachments}`);
    if (manifest.warnings.length) console.log(`  warnings:   ${JSON.stringify(manifest.warnings)}`);
    console.log('\nRecorded in lawful_access_log. Handle per docs/lawful-access-and-csam-response.md (minimize copies; chain of custody).');
  } catch (err) {
    // If the export fails before it is recorded as staged, every file written so far is removed. After
    // that point they are kept, so the recorded export can be reconciled.
    if (!committed) (staged ?? open)?.discard();
    throw err;
  } finally {
    await copyAfterAction(pool, copyStore);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
