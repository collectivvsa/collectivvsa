// Legal holds, one per group and case. A held group cannot be closed or deleted. Placing or renewing a
// hold needs one person, releasing one needs two approvals for that case, and every change is recorded in
// the legal-request log.
import type { Pool, PoolClient } from 'pg';
import { appendLawfulAccessLog } from './lawfulAccessLog.js';
import { consumeApprovals } from './authorizations.js';
import { lockHoldVsPushPrune } from '../initiatives/repository.js';
import { freezeReissueClock, thawReissueClock } from '../auth/organizerKeyReissue.js';

export interface LegalHoldMatch {
  initiativeId: string;
  title: string;
  status: string;
  legalHold: boolean;
  createdAt: Date;
  frozen: boolean;
  effectiveClock: Date;
  eventAhead: boolean;
  domain: string | null;
  hasDomain: boolean;
}

export class DomainScanIncompleteError extends Error {
  constructor(readonly undecryptableInitiativeIds: string[]) {
    super(
      `legal-hold domain scan is INCOMPLETE: ${undecryptableInitiativeIds.length} live initiative(s) ` +
        `could not be decrypted, so a domain match cannot be confirmed or ruled out for them. Refusing ` +
        `to act on a partial result (a missed match would leave evidence deletable). Retry (a transient ` +
        `KMS/Secret-Manager error?) or inspect these ids: ${undecryptableInitiativeIds.join(', ')}`,
    );
    this.name = 'DomainScanIncompleteError';
  }
}

// A hold cannot be placed once a group's close has begun, because its keys are being destroyed. The
// refusal changes nothing and logs nothing.
export class CloseAlreadyInProgressError extends Error {
  constructor(readonly initiativeId: string) {
    super(
      `cannot place a legal hold on ${initiativeId}: its close is already in progress (status=closing). ` +
        `The crypto-shred point of no return has passed, so a hold would not preserve anything -- no hold ` +
        `was placed and nothing was logged.`,
    );
    this.name = 'CloseAlreadyInProgressError';
  }
}

async function forEachInBatches<T>(items: T[], size: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map((item, j) => fn(item, i + j)));
  }
}

async function unwrapWithRetry(
  unwrapper: { unwrapDek(dekRef: string, wrapped: Buffer): Promise<string> },
  dekRef: string,
  wrapped: Buffer,
  attempts = 2,
): Promise<string> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await unwrapper.unwrapDek(dekRef, wrapped);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

type TitleUnwrapper = { unwrapDek(dekRef: string, wrapped: Buffer): Promise<string> };

async function decryptTitle(
  unwrapper: TitleUnwrapper | undefined,
  titleEnc: Buffer | null,
  dekRef: string,
): Promise<string> {
  if (!unwrapper || !titleEnc) return '[title unavailable]';
  try {
    return await unwrapper.unwrapDek(dekRef, titleEnc);
  } catch {
    return '[title unavailable]';
  }
}

async function decryptDomain(
  unwrapper: TitleUnwrapper | undefined,
  domainEnc: Buffer | null,
  dekRef: string,
): Promise<string | null> {
  if (!unwrapper || !domainEnc) return null;
  try {
    return (await unwrapper.unwrapDek(dekRef, domainEnc)).toLowerCase();
  } catch {
    return null;
  }
}

// Finds the groups a legal request points to, by group ID, exact email domain, or a search over domains
// and titles, decrypting each to compare. An exact domain lookup refuses to answer while any group not
// closing cannot be decrypted, and a search lists such groups.
export async function findInitiativesForLegalHold(
  db: Pool,
  sel: { domain?: string; code?: string; domainLike?: string; all?: boolean },
  unwrapper?: TitleUnwrapper,
): Promise<LegalHoldMatch[]> {
  type Row = {
    id: string; title_enc: Buffer | null; domain_enc: Buffer | null; content_dek_ref: string;
    status: string; legal_hold: boolean; frozen: boolean; created_at: Date;
    effective_clock: Date; event_ahead: boolean;
  };
  let rows: Row[];
  const decrypted = new Map<string, { domain: string | null; title?: string }>();
  const searching = sel.domainLike !== undefined || sel.all === true;
  if (sel.code) {
    ({ rows } = await db.query<Row>(
      `select id, title_enc, domain_enc, content_dek_ref, status, legal_hold, frozen, created_at,
            greatest(last_organizer_activity_at, coalesce(strike_date, 'epoch'::timestamptz),
                     coalesce(meeting_date, 'epoch'::timestamptz)) as effective_clock,
            ((strike_date is not null and strike_date > now())
              or (meeting_date is not null and meeting_date > now())) as event_ahead
       from initiatives where id = $1`,
      [sel.code],
    ));
  } else if (searching) {
    if (!unwrapper) throw new Error('a domain lookup requires a decrypt-capable key manager (domain is encrypted)');
    const needle = (sel.domainLike ?? '').toLowerCase();
    const { rows: all } = await db.query<Row>(
      `select id, title_enc, domain_enc, content_dek_ref, status, legal_hold, frozen, created_at,
            greatest(last_organizer_activity_at, coalesce(strike_date, 'epoch'::timestamptz),
                     coalesce(meeting_date, 'epoch'::timestamptz)) as effective_clock,
            ((strike_date is not null and strike_date > now())
              or (meeting_date is not null and meeting_date > now())) as event_ahead
       from initiatives order by created_at`,
    );
    const results: (Row | null)[] = new Array(all.length).fill(null);
    await forEachInBatches(all, 20, async (r, idx) => {
      let domain: string | null = null;
      let unreadable = false;
      if (r.domain_enc) {
        try {
          domain = (await unwrapWithRetry(unwrapper, r.content_dek_ref, r.domain_enc)).toLowerCase();
        } catch {
          unreadable = r.status !== 'closing';
        }
      }
      const title = await decryptTitle(unwrapper, r.title_enc, r.content_dek_ref);
      decrypted.set(r.id, { domain, title });
      const hit = sel.all === true || (domain ?? '').includes(needle) || title.toLowerCase().includes(needle);
      if (hit || unreadable) results[idx] = r;
    });
    rows = results.filter((r): r is Row => r !== null);
  } else {
    if (!unwrapper) throw new Error('a domain lookup requires a decrypt-capable key manager (domain is encrypted)');
    const target = (sel.domain ?? '').toLowerCase();
    const { rows: all } = await db.query<Row>(
      `select id, title_enc, domain_enc, content_dek_ref, status, legal_hold, frozen, created_at,
            greatest(last_organizer_activity_at, coalesce(strike_date, 'epoch'::timestamptz),
                     coalesce(meeting_date, 'epoch'::timestamptz)) as effective_clock,
            ((strike_date is not null and strike_date > now())
              or (meeting_date is not null and meeting_date > now())) as event_ahead
       from initiatives order by created_at`,
    );
    const results: (Row | null)[] = new Array(all.length).fill(null);
    const undecryptable: string[] = [];
    await forEachInBatches(all, 20, async (r, idx) => {
      if (!r.domain_enc) return;
      try {
        const domain = (await unwrapWithRetry(unwrapper, r.content_dek_ref, r.domain_enc)).toLowerCase();
        decrypted.set(r.id, { domain });
        if (domain === target) results[idx] = r;
      } catch {
        if (r.status !== 'closing') undecryptable.push(r.id);
      }
    });
    if (undecryptable.length > 0) throw new DomainScanIncompleteError(undecryptable);
    rows = results.filter((r): r is Row => r !== null);
  }
  return Promise.all(
    rows.map(async (r) => {
      const known = decrypted.get(r.id);
      return {
        initiativeId: r.id,
        title: known?.title ?? (await decryptTitle(unwrapper, r.title_enc, r.content_dek_ref)),
        status: r.status,
        legalHold: r.legal_hold,
        frozen: r.frozen,
        createdAt: r.created_at,
        effectiveClock: r.effective_clock,
        eventAhead: r.event_ahead,
        domain: known ? known.domain : await decryptDomain(unwrapper, r.domain_enc, r.content_dek_ref),
        hasDomain: r.domain_enc !== null,
      };
    }),
  );
}

export interface LegalHoldResult {
  initiativeId: string;
  was: boolean;
  now: boolean;
}

// Places or releases one case's hold and records it in the log, in one transaction. Placing a hold
// cancels any pending close request. Releasing an active hold uses two approvals for that case, and once
// no case holds the group, its inactivity clock restarts from the release.
export async function applyLegalHold(
  db: Pool,
  opts: { initiativeId: string; frozen: boolean; caseRef: string; runBy: string; generatedAt: string; expiresAt?: string | null },
): Promise<LegalHoldResult | null> {
  const client = await db.connect();
  try {
    await client.query('begin');
    await lockHoldVsPushPrune(client, opts.initiativeId);
    const cur = await client.query<{ legal_hold: boolean; status: string }>(
      'select legal_hold, status from initiatives where id = $1 for update',
      [opts.initiativeId],
    );
    const row = cur.rows[0];
    if (!row) {
      await client.query('rollback');
      return null;
    }
    const thisCaseActive =
      ((await client.query('select 1 from legal_holds where initiative_id = $1 and case_ref = $2', [opts.initiativeId, opts.caseRef])).rowCount ?? 0) > 0;
    const anyCaseActive = async (): Promise<boolean> =>
      ((await client.query('select 1 from legal_holds where initiative_id = $1 limit 1', [opts.initiativeId])).rowCount ?? 0) > 0;

    if (opts.frozen === true && row.status === 'closing') {
      await client.query('rollback');
      throw new CloseAlreadyInProgressError(opts.initiativeId);
    }

    if (opts.frozen) {
      await client.query(
        `insert into legal_holds (initiative_id, case_ref, placed_at, expires_at, renewals)
         values ($1, $2, $3, $4, 0)
         on conflict (initiative_id, case_ref) do nothing`,
        [opts.initiativeId, opts.caseRef, opts.generatedAt, opts.expiresAt ?? null],
      );
      await client.query('update initiatives set legal_hold = true, close_requested_at = null where id = $1', [opts.initiativeId]);
      await freezeReissueClock(client, opts.initiativeId);
    } else {
      if (thisCaseActive) {
        await consumeApprovals(client, { action: 'unfreeze', target: opts.initiativeId, caseRef: opts.caseRef });
        await client.query('delete from legal_holds where initiative_id = $1 and case_ref = $2', [opts.initiativeId, opts.caseRef]);
      }
      const stillHeld = await anyCaseActive();
      if (!stillHeld) await thawReissueClock(client, opts.initiativeId);
      await client.query(
        `update initiatives
            set legal_hold = $2,
                last_organizer_activity_at = case when $2 then last_organizer_activity_at else now() end
          where id = $1`,
        [opts.initiativeId, stillHeld],
      );
    }

    await appendLawfulAccessLog(client, {
      initiativeId: opts.initiativeId,
      caseRef: opts.caseRef,
      runBy: opts.runBy,
      generatedAt: opts.generatedAt,
      action: opts.frozen ? 'freeze' : 'unfreeze',
      recordCounts: null,
      payloadSha256: null,
    });
    await client.query('commit');
    return { initiativeId: opts.initiativeId, was: thisCaseActive, now: opts.frozen };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface RenewLegalHoldResult {
  initiativeId: string;
  expiresAt: string;
  renewals: number;
}

// Extends an active hold's review date. One person may do it, and it is recorded in the log with the
// number of renewals so far. A review date only prompts a review: nothing releases a hold by itself.
export async function renewLegalHold(
  db: Pool,
  opts: { initiativeId: string; caseRef: string; runBy: string; generatedAt: string; expiresAt: string },
): Promise<RenewLegalHoldResult | null> {
  const client = await db.connect();
  try {
    await client.query('begin');
    const cur = await client.query<{ renewals: number }>(
      'select renewals from legal_holds where initiative_id = $1 and case_ref = $2 for update',
      [opts.initiativeId, opts.caseRef],
    );
    const row = cur.rows[0];
    if (!row) {
      await client.query('rollback');
      return null;
    }
    const renewals = row.renewals + 1;
    await client.query('update legal_holds set expires_at = $3, renewals = $4 where initiative_id = $1 and case_ref = $2', [
      opts.initiativeId,
      opts.caseRef,
      opts.expiresAt,
      renewals,
    ]);
    await appendLawfulAccessLog(client, {
      initiativeId: opts.initiativeId,
      caseRef: opts.caseRef,
      runBy: opts.runBy,
      generatedAt: opts.generatedAt,
      action: 'renew',
      recordCounts: { renewals },
      payloadSha256: null,
    });
    await client.query('commit');
    return { initiativeId: opts.initiativeId, expiresAt: opts.expiresAt, renewals };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface ActiveLegalHold {
  initiativeId: string;
  caseRef: string;
  placedAt: Date;
  expiresAt: Date | null;
  renewals: number;
  overdue: boolean;
}

// Whether this case holds the group. An export needs a hold for its own case, not just any hold.
export async function hasActiveHoldForCase(
  db: Pool | PoolClient,
  initiativeId: string,
  caseRef: string,
): Promise<boolean> {
  const { rowCount } = await db.query('select 1 from legal_holds where initiative_id = $1 and case_ref = $2', [
    initiativeId,
    caseRef,
  ]);
  return (rowCount ?? 0) > 0;
}

// Lists every active hold, one per group and case, with its review date. A hold without a review date
// counts as due.
export async function listActiveLegalHolds(db: Pool): Promise<ActiveLegalHold[]> {
  const { rows } = await db.query<{
    initiative_id: string;
    case_ref: string;
    placed_at: Date;
    expires_at: Date | null;
    renewals: number;
    overdue: boolean;
  }>(
    `select initiative_id, case_ref, placed_at, expires_at, renewals,
            (expires_at is null or expires_at < now()) as overdue
     from legal_holds
     order by expires_at asc nulls last, initiative_id, case_ref`,
  );
  return rows.map((r) => ({
    initiativeId: r.initiative_id,
    caseRef: r.case_ref,
    placedAt: r.placed_at,
    expiresAt: r.expires_at,
    renewals: r.renewals,
    overdue: r.overdue,
  }));
}

// Counts the holds past their review date, for the closing process, which logs only the number. Its
// database role can read the review dates and not the case references.
export async function countOverdueLegalHolds(db: Pool): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    'select count(*)::int as count from legal_holds where expires_at is null or expires_at < now()',
  );
  return Number(rows[0]?.count ?? 0);
}
