// Creates a console account for an operator, an approver or a labor organizer, or gives one temporary values again. The
// console asks its holder for their own at the next sign-in. The password is hashed with argon2 and the one-time-code secret is
// encrypted. In a cloud job it refuses to generate either, so neither is printed to the logs.
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { loadConfig } from '../dist/config.js';
import { createPool } from '../dist/db/pool.js';
import { insertAdminAccount } from '../dist/admin/repository.js';
import { resetAdminCredentials } from '../dist/admin/ownCredentials.js';
import { generateTotpSecret, otpauthUrl } from '../dist/admin/totp.js';
import { encryptTotpSecret } from '../dist/admin/totpSecret.js';

const ON_CLOUD_RUN = process.env.K_SERVICE !== undefined || process.env.CLOUD_RUN_JOB !== undefined;

async function main() {
  const config = loadConfig('api');
  if (!config.admin) {
    console.error('Set ADMIN_JWT_SIGNING_SECRET and ADMIN_TOTP_ENC_KEY (32-byte hex each) first.');
    process.exit(1);
    return;
  }

  const asApprover = process.argv.includes('--approver');
  const asProfessional = process.argv.includes('--professional');
  if (asApprover && asProfessional) {
    console.error('An account is one or the other: pass --approver or --professional, not both.');
    process.exit(1);
    return;
  }
  const reset = process.argv.includes('--reset');
  if (reset && (asApprover || asProfessional)) {
    console.error('--reset keeps what the account is: pass it alone.');
    process.exit(1);
    return;
  }
  const role = asApprover ? 'approver' : asProfessional ? 'professional' : 'operator';
  const username = process.argv.filter((a) => !a.startsWith('--'))[2] ?? process.env.ADMIN_USERNAME;
  if (!username) {
    console.error('Usage: create-admin <username> [--approver | --professional | --reset]   (or set ADMIN_USERNAME)');
    process.exit(1);
    return;
  }

  const suppliedPassword = process.env.ADMIN_PASSWORD;
  const suppliedTotp = process.env.ADMIN_TOTP_SECRET;

  if (ON_CLOUD_RUN && (!suppliedPassword || !suppliedTotp)) {
    console.error(
      'Refusing to generate credentials on Cloud Run: stdout here is Cloud Logging, and a printed\n' +
        'password plus TOTP seed is a working operator credential in a store that outlives the initiative\n' +
        'it was created for. Supply ADMIN_PASSWORD and ADMIN_TOTP_SECRET (see the docblock for how to\n' +
        'generate them locally, which needs no database), mount them from a secret, and destroy that\n' +
        'secret version once you have enrolled.',
    );
    process.exit(1);
    return;
  }

  const generatedPassword = suppliedPassword === undefined;
  const password = suppliedPassword ?? randomBytes(18).toString('base64url');
  const totpSecret = suppliedTotp ?? generateTotpSecret();

  const passwordHash = await argon2.hash(password);
  const totpSecretEnc = encryptTotpSecret(config.admin.totpEncKey, totpSecret);

  const pool = createPool(config.admin.databaseUrl);
  try {
    const id = reset
      ? await resetAdminCredentials(pool, username, { passwordHash, totpSecretEnc })
      : await insertAdminAccount(pool, { username, passwordHash, totpSecretEnc, role });
    if (id === null) {
      console.error(`No active account named "${username}". A withdrawn one is restored first: revoke-admin --username=${username} --restore --confirm`);
      process.exitCode = 1;
      return;
    }
    console.log(
      reset
        ? '\nTemporary password and authenticator secret set. Their own no longer work, and every session has ended.'
        : `\n${{ approver: 'Approver', professional: 'Labor organizer', operator: 'Admin' }[role]} account created.`,
    );
    console.log(`  id:       ${id}`);
    console.log(`  username: ${username}`);
    if (asProfessional) {
      console.log("  role:     professional  <-- members' conversations with them, and their chats; nothing else in the console");
    }
    if (asApprover) {
      console.log('  role:     approver  <-- reaches the approval screen and NOTHING else in the console');
      console.log('\nStill to do, or this account can sign in and do nothing:');
      console.log(`  compliance-approver-add --label="<name>" --admin-username=${username} --confirm`);
    }

    console.log('\nThese are temporary: at the first sign-in the console asks for a password and authenticator of their own.');

    if (ON_CLOUD_RUN) {
      console.log('\nEnrol with the ADMIN_PASSWORD and ADMIN_TOTP_SECRET you supplied, then destroy that');
      console.log('secret version. Nothing sensitive has been printed.\n');
      return;
    }

    if (generatedPassword) {
      console.log(`  password: ${password}   <-- shown once; store it now`);
    }
    console.log('\nEnroll this in your authenticator app (scan the QR from the URL, or paste it):');
    console.log(`  ${otpauthUrl(totpSecret, { account: username, issuer: 'CollectivvsA' })}`);
    console.log(`  (manual entry key: ${totpSecret})\n`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
