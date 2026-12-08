// Withdraws or restores an operator console account. Revoking keeps the account's record of actions,
// refuses its sign-in and refresh, and revokes its sessions. An access token already issued stays valid
// up to 15 minutes.
import { loadConfig } from '../dist/config.js';
import { createPool } from '../dist/db/pool.js';
import { setAdminRevoked } from '../dist/admin/repository.js';
import { revokeAllForAdmin } from '../dist/admin/session.js';

function arg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const config = loadConfig('api');
  if (!config.admin) {
    console.error('Set ADMIN_JWT_SIGNING_SECRET and ADMIN_TOTP_ENC_KEY (32-byte hex each) first.');
    process.exit(1);
    return;
  }

  const username = arg('username');
  const restore = flag('restore');
  if (!username || !flag('confirm')) {
    console.error('Usage: revoke-admin --username=<u> [--restore] --confirm');
    console.error('  Withdraws (or restores) an operator account. Prefer this over deleting the row:');
    console.error('  a delete nulls admin_access_log.admin_id and erases who did what.');
    process.exit(1);
    return;
  }

  const pool = createPool(config.admin.databaseUrl);
  try {
    const adminId = await setAdminRevoked(pool, username, !restore);
    if (!adminId) {
      console.error(`No operator account named "${username}".`);
      process.exit(1);
      return;
    }
    if (restore) {
      console.log(`\nOperator "${username}" restored (${adminId}). They can sign in again.`);
      console.log('Their previous sessions stay revoked -- they will need to log in fresh.\n');
      return;
    }
    await revokeAllForAdmin(pool, adminId);
    console.log(`\nOperator "${username}" revoked (${adminId}).`);
    console.log('  - login: refused');
    console.log('  - refresh rotation: refused, and their token family is revoked');
    console.log('  - already-issued access token: valid for up to 15 more minutes (see the note in this script)');
    console.log('  - audit trail: preserved -- admin_access_log still points at this account\n');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
