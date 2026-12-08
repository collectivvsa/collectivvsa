// After a database restore, lists groups whose keys are gone from the secret store and, when asked, sends
// them through the ordinary close path. Its access to the secret store is read-only, and it names only
// the groups that are held or uncertain.
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createBullMqRedisClient } from '../src/lib/redis.js';
import { recordCloseIntent } from '../src/initiatives/repository.js';
import { createCloseInitiativeQueue, enqueueCloseInitiative } from '../src/deletion/queue.js';
import {
  applyRestoreCleanup,
  deletionRefusal,
  planRestoreCleanup,
  probeDek,
  type RestorePlanEntry,
} from '../src/deletion/shreddedInitiatives.js';
import { hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const remove = hasFlag('delete');
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can read initiatives.');
    process.exit(1);
    return;
  }
  const config = loadConfig('compliance');
  if (config.keyManagerProvider !== 'gcp-kms' || !config.gcpKms) {
    console.error('KEY_MANAGER=gcp-kms (with GCP_PROJECT_ID) is required. Under the dev key manager the keys are stored in');
    console.error('the database itself and come back with any restore, so there is nothing to find.');
    process.exit(1);
    return;
  }

  const { createGcpSecretManagerStore, readOnlySecretStore } = await import('../src/secrets/secretStore.js');
  const store = readOnlySecretStore(await createGcpSecretManagerStore(config.gcpKms.projectId, config.queuePrefix));

  const pool = createPool(url);
  try {
    const plan = await planRestoreCleanup(pool, (ref) => probeDek(store, ref));
    report(plan);

    if (!remove) {
      const pending = plan.filter((e) => e.verdict === 'remove' || e.verdict === 'closing').length;
      console.log(`\nDRY RUN: nothing changed.${pending > 0 ? ` Re-run with --delete to close the ${pending} listed for removal.` : ''}`);
      return;
    }

    const refusal = deletionRefusal(plan);
    if (refusal) {
      console.error(`\nREFUSED: ${refusal}.`);
      console.error('Check GCP_PROJECT_ID, the service account, and its read access to the key store.');
      process.exit(1);
      return;
    }
    const redis = createBullMqRedisClient(config.redisUrl);
    const queue = createCloseInitiativeQueue(redis, config.queuePrefix);
    try {
      const enqueued = await applyRestoreCleanup(plan, {
        recordIntent: (id) => recordCloseIntent(pool, id),
        enqueueClose: (id) => enqueueCloseInitiative(queue, { initiativeId: id }, 0),
      });
      console.log(`\nEnqueued ${enqueued.length} close job(s) on ${config.queuePrefix}. The close worker removes them within minutes.`);
      console.log('Confirm by running this again without --delete: they should no longer be listed.');
    } finally {
      await queue.close();
      await redis.quit();
    }
  } finally {
    await pool.end();
  }
}

function report(plan: RestorePlanEntry[]): void {
  const count = (v: RestorePlanEntry['verdict']) => plan.filter((e) => e.verdict === v).length;
  console.log(`\nInitiatives checked: ${plan.length}`);
  console.log(`  live (both keys answer):                   ${count('keep')}`);
  console.log(`  to remove (a key is gone, nothing holds it): ${count('remove')}`);
  console.log(`  mid-close at the restore point:            ${count('closing')}`);
  console.log(`  key gone but HELD (needs a decision):      ${count('held')}`);
  console.log(`  could not tell (needs a look):             ${count('check')}`);
  for (const e of plan.filter((x) => x.verdict === 'held')) {
    const why = [e.legalHold ? 'legal hold' : null, e.frozen ? 'freeze' : null].filter(Boolean).join(' + ');
    console.log(`  HELD   ${e.id}  ${why}  content=${e.content} contact=${e.contact}`);
  }
  for (const e of plan.filter((x) => x.verdict === 'check')) {
    console.log(`  CHECK  ${e.id}  content=${e.content} contact=${e.contact}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
