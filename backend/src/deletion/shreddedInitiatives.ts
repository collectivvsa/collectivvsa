// After a database restore, finds groups that had already closed: their keys are gone from the secret
// store, which a restore does not bring back. Those it removes go through the ordinary close path, with
// no closure notice.
import type { Pool, PoolClient } from 'pg';
import type { SecretStore } from '../secrets/secretStore.js';

type Queryable = Pool | PoolClient;

export type DekState = 'live' | 'gone' | 'destroyed' | 'unknown' | 'none';

export type RestoreVerdict = 'keep' | 'remove' | 'closing' | 'held' | 'check';

export function classifyDekAccessError(err: unknown): 'gone' | 'destroyed' | 'unknown' {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  const message = String((err as { message?: unknown; details?: unknown } | null | undefined)?.message ?? '')
    + ' '
    + String((err as { details?: unknown } | null | undefined)?.details ?? '');
  if (code === 5) return 'gone';
  if (code === 9 && /DESTROYED/i.test(message)) return 'destroyed';
  return 'unknown';
}

// Asks whether a key exists by reading it, and zeroes the bytes as soon as it has the answer.
export async function probeDek(store: Pick<SecretStore, 'access'>, ref: string | null): Promise<DekState> {
  if (!ref) return 'none';
  try {
    const payload = await store.access(ref);
    payload.fill(0);
    return 'live';
  } catch (err) {
    return classifyDekAccessError(err);
  }
}

export interface RestoredInitiative {
  id: string;
  status: string;
  frozen: boolean;
  legalHold: boolean;
  contentDekRef: string | null;
  contactDekRef: string | null;
}

const isGone = (s: DekState) => s === 'gone' || s === 'destroyed';

// A group is removed only when one of its keys is reported gone or destroyed and nothing holds it. A held
// group, or one whose check failed for another reason, is left for a person to decide.
export function decideAfterRestore(row: Pick<RestoredInitiative, 'status' | 'frozen' | 'legalHold'>, content: DekState, contact: DekState): RestoreVerdict {
  if (isGone(content) || isGone(contact)) {
    if (row.status === 'closing') return 'closing';
    if (row.frozen || row.legalHold) return 'held';
    return 'remove';
  }
  if (content === 'unknown' || contact === 'unknown') return 'check';
  return 'keep';
}

export interface RestorePlanEntry extends RestoredInitiative {
  content: DekState;
  contact: DekState;
  verdict: RestoreVerdict;
}

export async function planRestoreCleanup(
  db: Queryable,
  probe: (ref: string | null) => Promise<DekState>,
): Promise<RestorePlanEntry[]> {
  const { rows } = await db.query<{
    id: string;
    status: string;
    frozen: boolean;
    legal_hold: boolean;
    content_dek_ref: string | null;
    contact_dek_ref: string | null;
  }>('select id, status, frozen, legal_hold, content_dek_ref, contact_dek_ref from initiatives order by created_at, id');
  const plan: RestorePlanEntry[] = [];
  for (const r of rows) {
    const content = await probe(r.content_dek_ref);
    const contact = await probe(r.contact_dek_ref);
    const entry: RestoredInitiative = {
      id: r.id,
      status: r.status,
      frozen: r.frozen,
      legalHold: r.legal_hold,
      contentDekRef: r.content_dek_ref,
      contactDekRef: r.contact_dek_ref,
    };
    plan.push({ ...entry, content, contact, verdict: decideAfterRestore(entry, content, contact) });
  }
  return plan;
}

// Refuses to remove anything if no group's key answered at all, since that points to a fault in the check
// itself.
export function deletionRefusal(plan: RestorePlanEntry[]): string | null {
  const probed = plan.filter((e) => e.content !== 'none' || e.contact !== 'none');
  if (probed.length === 0) return null;
  const anyLive = probed.some((e) => e.content === 'live' || e.contact === 'live');
  return anyLive ? null : 'no initiative has a key that answered, so the probe itself is suspect; nothing was deleted';
}

export interface CleanupDeps {
  recordIntent(initiativeId: string): Promise<void>;
  enqueueClose(initiativeId: string): Promise<void>;
}

// For each group to remove, records a close request and queues the ordinary close job. Held and uncertain
// groups are never touched.
export async function applyRestoreCleanup(plan: RestorePlanEntry[], deps: CleanupDeps): Promise<string[]> {
  const refusal = deletionRefusal(plan);
  if (refusal) throw new Error(refusal);
  const enqueued: string[] = [];
  for (const entry of plan) {
    if (entry.verdict === 'remove') {
      await deps.recordIntent(entry.id);
      await deps.enqueueClose(entry.id);
      enqueued.push(entry.id);
    } else if (entry.verdict === 'closing') {
      await deps.enqueueClose(entry.id);
      enqueued.push(entry.id);
    }
  }
  return enqueued;
}
