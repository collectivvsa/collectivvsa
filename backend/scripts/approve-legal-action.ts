// The legal-request tool an approver uses to record one approval with their ID and secret. Approvals are
// single-use and expire within seven days.
import { createPool } from '../src/db/pool.js';
import {
  recordAuthorization,
  countDistinctApprovals,
  REQUIRED_APPROVALS,
  MAX_APPROVAL_TTL_HOURS,
  APPROVAL_TTL_TOO_LONG_CODE,
  type DualControlAction,
} from '../src/compliance/authorizations.js';
import { arg, hasFlag } from './cliArg.js';

async function main(): Promise<void> {
  const approverId = arg('approver-id');
  const action = arg('action') as DualControlAction | undefined;
  const target = arg('target');
  const caseRef = arg('case');
  const ttlHours = Number(arg('ttl-hours') ?? '72');
  const secret = process.env.COMPLIANCE_APPROVER_SECRET;

  if (!approverId || (action !== 'export' && action !== 'unfreeze' && action !== 'confirm-identity') || !target || !caseRef) {
    console.error('Usage: COMPLIANCE_APPROVER_SECRET=<secret> npm run approve-legal-action -- --approver-id=<yourId> --action=<export|unfreeze|confirm-identity> --target=<initiativeId> --case=<ref> [--ttl-hours=72, max 168]');
    process.exit(1);
    return;
  }
  if (!secret) {
    console.error('Set COMPLIANCE_APPROVER_SECRET (your personal approver secret) in the environment.');
    process.exit(1);
    return;
  }
  if (!Number.isFinite(ttlHours) || ttlHours <= 0) {
    console.error('--ttl-hours must be a positive number.');
    process.exit(1);
    return;
  }
  if (ttlHours > MAX_APPROVAL_TTL_HOURS) {
    console.error(
      `--ttl-hours may not exceed ${MAX_APPROVAL_TTL_HOURS} (7 days). An approval is meant to say that ` +
        'two people agreed about this matter now, so it must not be bankable months ahead. ' +
        'If the matter is still open when it lapses, record a fresh approval.',
    );
    process.exit(1);
    return;
  }

  // In a cloud job it connects only as the approver's restricted database role, which cannot export or
  // read content, and refuses to fall back to the privileged connection.
  const ON_CLOUD_RUN = process.env.K_SERVICE !== undefined || process.env.CLOUD_RUN_JOB !== undefined;
  const fallbackUrl = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  const approverUrl = process.env.COMPLIANCE_APPROVER_DATABASE_URL;
  if (ON_CLOUD_RUN && !approverUrl && fallbackUrl) {
    console.error(
      'Refusing to record an approval over a fallback connection in a Cloud Run Job.\n'
        + 'COMPLIANCE_APPROVER_DATABASE_URL is unset, so this would run as the owner rather than as\n'
        + 'cva_compliance_approver -- the restricted role that cannot export or read content, which is\n'
        + 'what separates an approver from the operator who runs the export. A Job that holds the owner\n'
        + 'connection AND can record approvals is single control wearing a dual-control label.\n'
        + 'Give the approve Job its own service account and COMPLIANCE_APPROVER_DATABASE_URL only\n'
        + '(see docs/commands.md, "The compliance Jobs").',
    );
    process.exit(1);
    return;
  }
  const url = approverUrl ?? fallbackUrl;
  if (!url) {
    console.error('Set COMPLIANCE_APPROVER_DATABASE_URL (the cva_compliance_approver role) -- or COMPLIANCE_DATABASE_URL / DATABASE_URL in dev.');
    process.exit(1);
    return;
  }

  const pool = createPool(url);
  try {
    const { rows } = await pool.query<{ label: string }>(
      'select label from compliance_approvers where id = $1 and revoked_at is null',
      [approverId],
    );
    const label = rows[0]?.label;
    if (!label) {
      console.error('That approver id is not an active approver. (Revoked or mistyped?)');
      process.exit(1);
      return;
    }
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
    try {
      await recordAuthorization(pool, { action, target, caseRef, approverId, secret, expiresAt });
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === APPROVAL_TTL_TOO_LONG_CODE) {
        console.error(
          `That expiry is more than ${MAX_APPROVAL_TTL_HOURS} hours (7 days) away, which the database ` +
            'refuses. If your --ttl-hours is within the limit, check the clock on this machine against ' +
            "the database's.",
        );
      } else if (code === '28000') {
        console.error('That approver secret does not match this id. (Mistyped?)');
      } else {
        console.error('Recording the approval failed.');
        console.error(err);
      }
      process.exit(1);
      return;
    }
    console.log(`\nApproval recorded by "${label}" for ${action} of ${target} (case ${caseRef}).`);
    console.log(`  expires: ${expiresAt}`);
    try {
      const have = await countDistinctApprovals(pool, { action, target, caseRef });
      console.log(`  distinct approvals now: ${have} of ${REQUIRED_APPROVALS} required.`);
      if (have >= REQUIRED_APPROVALS) {
        const next =
          action === 'export'
            ? 'the export can now be run (npm run export-initiative).'
            : action === 'unfreeze'
              ? 'the legal-hold release can now be run (npm run freeze-initiative -- ... --unfreeze).'
              : 'the confirmation can now be run (npm run confirm-identity).';
        console.log(`  Threshold met -- ${next}`);
      } else {
        console.log(`  Need ${REQUIRED_APPROVALS - have} more distinct approver(s).`);
      }
    } catch {
      console.log("  (Approval saved. The running count isn't visible to the approver role.)");
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
