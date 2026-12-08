// The legal-request tool for legal holds: finds groups by ID, exact domain or search, and places, renews
// or releases a hold for one case. A search never places a hold, a run without confirmation changes
// nothing, and a release needs two approvals.
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { copyAfterAction, requireCopyStore } from '../src/compliance/lawfulLogCopies.js';
import { createComplianceKeyManager } from '../src/secrets/keyManagerFactory.js';
import {
  findInitiativesForLegalHold,
  applyLegalHold,
  listActiveLegalHolds,
  renewLegalHold,
  CloseAlreadyInProgressError,
  DomainScanIncompleteError,
} from '../src/compliance/legalHold.js';
import { InsufficientApprovalsError } from '../src/compliance/authorizations.js';
import { arg, hasFlag } from './cliArg.js';

function autoDeleteNote(m: { legalHold: boolean; frozen: boolean; eventAhead: boolean; effectiveClock: Date }, days: number): string {
  if (m.legalHold) return 'autodelete=BLOCKED (legal hold)';
  if (m.frozen) return 'autodelete=BLOCKED (frozen)';
  if (m.eventAhead) return 'autodelete=paused (event ahead)';
  const left = Math.ceil((m.effectiveClock.getTime() + days * 86_400_000 - Date.now()) / 86_400_000);
  return left <= 0 ? 'autodelete=DUE NOW' : `autodelete=in ${left}d`;
}

function plusDays(baseIso: string, days: number): string {
  return new Date(Date.parse(baseIso) + days * 86_400_000).toISOString();
}

async function main(): Promise<void> {
  const domain = arg('domain');
  const code = arg('code');
  const domainLike = arg('domain-like');
  const listAll = hasFlag('list');
  const caseRef = arg('case');
  const runBy = arg('by');
  const unfreeze = hasFlag('unfreeze');
  const renew = hasFlag('renew');
  const confirmed = hasFlag('confirm');
  const daysArg = arg('days');

  const searching = domainLike !== undefined || listAll;
  const selectors = [domain, code, domainLike].filter((v) => v !== undefined).length + (listAll ? 1 : 0);
  if (selectors !== 1) {
    console.error('Usage: npm run freeze-initiative -- (--domain=<d> | --code=<inviteCode> | --domain-like=<fragment> | --list) [--case=<ref> --by=<name>] [--days=N] [--renew|--unfreeze] --confirm');
    console.error('Provide exactly one selector. This is a logged legal-hold action for legal process only.');
    console.error('  --domain / --code   target one thing, and can be --confirm-ed');
    console.error('  --domain-like / --list   SEARCH when an order names a company rather than a domain; they never freeze');
    process.exit(1);
    return;
  }
  // A search or a full list refuses confirmation, so a substring can never place holds.
  if (searching && confirmed) {
    console.error('\n--confirm is refused with --domain-like / --list: these SEARCH, and a substring must never freeze.');
    console.error('Find the one you mean below, then re-run with its exact --domain= (or --code=<initiativeId>).');
    process.exit(1);
    return;
  }
  if (renew && unfreeze) {
    console.error('Pass at most one of --renew or --unfreeze.');
    process.exit(1);
    return;
  }
  if (daysArg !== undefined && (!Number.isFinite(Number(daysArg)) || Number(daysArg) <= 0)) {
    console.error('--days must be a positive number.');
    process.exit(1);
    return;
  }

  const url = process.env.COMPLIANCE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error('Set COMPLIANCE_DATABASE_URL (or DATABASE_URL) to a PRIVILEGED connection that can read `domain` + write lawful_access_log.');
    process.exit(1);
    return;
  }

  const config = loadConfig('compliance');
  const mode = renew ? 'RENEW' : unfreeze ? 'UNFREEZE' : 'FREEZE';
  const windowDays = daysArg !== undefined ? Number(daysArg) : renew ? config.legalHoldRenewalDays : config.legalHoldDays;

  const copyStore = await requireCopyStore();
  const pool = createPool(url);
  try {
    const keyManager = await createComplianceKeyManager(pool, config);
    let matches;
    try {
      matches = await findInitiativesForLegalHold(pool, { domain, code, domainLike, all: listAll }, keyManager);
    } catch (err) {
      if (err instanceof DomainScanIncompleteError) {
        console.error(`\n${err.message}`);
        process.exit(1);
        return;
      }
      throw err;
    }
    if (matches.length === 0) {
      if (searching) {
        console.log(`\nNo initiative matched ${listAll ? 'anything (the platform is empty)' : `"${domainLike}"`}.`);
        return;
      }
      console.error(`No initiative found for ${domain ? `domain "${domain}"` : `code "${code}"`}.`);
      process.exit(1);
      return;
    }

    console.log(`\nMatches (${matches.length}):`);
    for (const m of matches) {
      const dom = m.domain ?? (m.hasDomain ? '[unreadable]' : '[none: in-person group]');
      const clock = autoDeleteNote(m, config.inactivityAutoDeleteDays);
      console.log(`  ${m.initiativeId}  domain=${dom}  status=${m.status}  legal_hold=${m.legalHold}  ${clock}  created=${m.createdAt.toISOString()}  "${m.title}"`);
    }
    const unreadable = matches.filter((m) => m.domain === null && m.hasDomain).length;
    if (unreadable > 0) {
      console.log(`\n${unreadable} row(s) above could not be decrypted and are shown regardless of the search, because one of them could be the target.`);
    }
    if (searching) {
      console.log('\nSearch only -- nothing changed, and --confirm is refused here.');
      console.log('Re-run with the exact --domain= of the one you mean, plus --case=<ref> --by=<name> --confirm, to place the hold.');
      return;
    }

    if (!confirmed) {
      const suffix = mode === 'UNFREEZE' ? '' : ` (clock: ${windowDays} days)`;
      console.log(`\nDry run -- nothing changed. Re-run with --case=<ref> --by=<name> --confirm to ${mode} the above${suffix}.`);
      return;
    }
    if (!caseRef || !runBy) {
      console.error('\n--case=<ref> and --by=<name> are required with --confirm (they are recorded in the audit log).');
      process.exit(1);
      return;
    }

    const generatedAt = new Date().toISOString();
    const expiresAt = plusDays(generatedAt, windowDays);
    console.log(`\n${mode} ${matches.length} initiative(s) -- case ${caseRef}, by ${runBy}:`);
    let blocked = 0;
    let blockedByApprovals = 0;
    let blockedByClose = 0;
    for (const m of matches) {
      try {
        if (mode === 'RENEW') {
          const res = await renewLegalHold(pool, { initiativeId: m.initiativeId, caseRef, runBy, generatedAt, expiresAt });
          console.log(
            res
              ? `  ${m.initiativeId}: RENEWED (expires ${res.expiresAt}, renewal #${res.renewals}) (logged)`
              : `  ${m.initiativeId}: no active hold to renew (skipped)`,
          );
        } else {
          const frozen = mode === 'FREEZE';
          const res = await applyLegalHold(pool, {
            initiativeId: m.initiativeId,
            frozen,
            caseRef,
            runBy,
            generatedAt,
            expiresAt: frozen ? expiresAt : null,
          });
          if (!res) {
            console.log(`  ${m.initiativeId}: gone (skipped)`);
          } else if (res.was === res.now) {
            console.log(`  ${m.initiativeId}: already ${frozen ? 'under hold' : 'released'} (logged)`);
          } else {
            console.log(`  ${m.initiativeId}: ${frozen ? `HELD (expires ${expiresAt})` : 'RELEASED'} (logged)`);
          }
        }
      } catch (err) {
        if (err instanceof InsufficientApprovalsError) {
          blocked += 1;
          blockedByApprovals += 1;
          console.log(`  ${m.initiativeId}: BLOCKED -- ${err.have}/${err.need} approvals. Have approvers run: approve-legal-action --action=unfreeze --target=${m.initiativeId} --case=${caseRef}`);
        } else if (err instanceof CloseAlreadyInProgressError) {
          blocked += 1;
          blockedByClose += 1;
          console.log(`  ${m.initiativeId}: TOO LATE -- close already in progress (status=closing); a hold cannot preserve it. Nothing was logged.`);
        } else {
          throw err;
        }
      }
    }
    // If any group was refused, the run ends with an error and prints no success message.
    if (blocked > 0) {
      const verb = mode === 'FREEZE' ? 'held' : mode === 'RENEW' ? 'renewed' : 'released';
      console.error(`\nNOT ${verb.toUpperCase()}: ${blocked} of ${matches.length} initiative(s). See the lines above for each.`);
      if (blockedByApprovals > 0) {
        console.error(`  ${blockedByApprovals} still need two distinct approvers (CONF-1) for this case.`);
      }
      if (blockedByClose > 0) {
        console.error(`  ${blockedByClose} are past the crypto-shred point of no return and can no longer be preserved.`);
      }
      process.exitCode = 1;
      return;
    }
    if (mode === 'UNFREEZE') {
      // After a release, lists any other cases still holding the same group.
      const remaining = (await listActiveLegalHolds(pool)).filter((h) => matches.some((m) => m.initiativeId === h.initiativeId));
      if (remaining.length > 0) {
        console.log(`\nSTILL UNDER HOLD -- this case is released, ${remaining.length} other case(s) still preserve it:`);
        for (const h of remaining) {
          console.log(`  ${h.initiativeId}  case=${h.caseRef}  placed=${h.placedAt.toISOString()}`);
        }
        console.log('Deletion stays blocked, and members stay read-only, until every case above is released.');
        return;
      }
    }
    console.log(
      mode === 'FREEZE'
        ? '\nHeld. Deletion is now blocked; run `npm run export-initiative` to preserve, per docs/lawful-access-and-csam-response.md.'
        : mode === 'RENEW'
          ? '\nRenewed. Review again before the new expiry with `npm run list-legal-holds`.'
          : '\nReleased. The hold is lifted; the initiative can be closed/auto-deleted again.',
    );
  } finally {
    await copyAfterAction(pool, copyStore);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
