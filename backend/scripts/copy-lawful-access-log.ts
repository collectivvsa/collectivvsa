// Copies every legal-request log entry that has no copy yet to the bucket, for a copy a tool could not
// make after its own work. Prints how many it copied.
import { createPool } from '../src/db/pool.js';
import { copyLawfulAccessLog, requireCopyStore } from '../src/compliance/lawfulLogCopies.js';

async function main(): Promise<void> {
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a connection that can read lawful_access_log.');
    process.exit(1);
    return;
  }
  const store = await requireCopyStore();
  if (!store) {
    console.error('Set LAWFUL_LOG_COPY_BUCKET (or LAWFUL_LOG_COPY_DIR outside production): there is nowhere to copy to.');
    process.exit(1);
    return;
  }
  const pool = createPool(url);
  try {
    const copied = await copyLawfulAccessLog(pool, store);
    console.log(`lawful_access_log: ${copied} entr${copied === 1 ? 'y' : 'ies'} copied.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('copying the legal-request log failed:', err instanceof Error ? err.message : 'unknown error');
  process.exit(1);
});
