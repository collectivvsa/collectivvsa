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
