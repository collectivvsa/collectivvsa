// The legal-request tool that files or cancels a request for approval and prints its short reference. The
// reference names the matter and authorizes nothing: each approver still approves with their own sign-in.
import { createPool } from '../src/db/pool.js';
import {
  createApprovalRequest,
  cancelApprovalRequest,
  REQUEST_TTL_HOURS,
  MAX_REQUEST_TTL_HOURS,
} from '../src/compliance/approvalRequests.js';
import type { DualControlAction } from '../src/compliance/authorizations.js';
import { arg, hasFlag } from './cliArg.js';

const ACTIONS: DualControlAction[] = ['export', 'unfreeze', 'confirm-identity'];

function usage(): never {
  console.error(
    'Usage:\n'
    + '  npm run compliance-request-add -- --action=<export|unfreeze|confirm-identity> \\\n'
    + `      --target=<initiativeId> --case=<ref> [--ttl-hours=${REQUEST_TTL_HOURS}, max ${MAX_REQUEST_TTL_HOURS}]\n`
    + '  npm run compliance-request-add -- --cancel=<reference>',
  );
  process.exit(1);
}

async function main(): Promise<void> {
  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection.');
    process.exit(1);
    return;
  }

  const pool = createPool(url);
  try {
    const cancel = arg('cancel');
    if (cancel) {
      const done = await cancelApprovalRequest(pool, cancel.trim().toLowerCase());
      console.log(done ? `Cancelled ${cancel}.` : `Nothing to cancel: ${cancel} is unknown or already cancelled.`);
      return;
    }

    const action = arg('action') as DualControlAction | undefined;
    const target = arg('target');
    const caseRef = arg('case');
    if (!action || !ACTIONS.includes(action) || !target || !caseRef) usage();

    const ttlRaw = arg('ttl-hours');
    const ttlHours = ttlRaw === undefined ? undefined : Number(ttlRaw);
    if (ttlHours !== undefined && (!Number.isFinite(ttlHours) || ttlHours <= 0)) usage();

    const { reference, expiresAt } = await createApprovalRequest(pool, {
      action,
      target,
      caseRef,
      requestedBy: arg('by') ?? null,
      ttlHours,
    });

    console.log('\nApproval request filed.');
    console.log(`  reference: ${reference}   <-- send this to the approvers`);
    console.log(`  action:    ${action}`);
    console.log(`  target:    ${target}`);
    console.log(`  case:      ${caseRef}`);
    console.log(`  expires:   ${expiresAt.toISOString()}`);
    console.log('\nEach approver signs in at /approve, enters that reference, and approves.');
    console.log('They need their OWN account: two approvals from one person is one approval.');
    console.log('The reference is not a credential: it names the matter, it authorises nothing.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
