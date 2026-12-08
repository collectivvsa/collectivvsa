// Whether a member's app can write to the organizing team yet, as the app reports it. Kept encrypted under
// the content key with no time, the newest only, never for the organizers, and refused while the group is
// frozen, held or closing.
import type { Pool } from 'pg';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { contentDekRef } from '../noShortcuts/common.js';
import { isLeadRow } from '../roomKeys/repository.js';

export interface CanWriteKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, ciphertext: Buffer): Promise<string>;
}

export type CanWriteOutcome = 'stored' | 'organizing_team' | 'no_member' | 'frozen';

export async function setTeamCanWrite(pool: Pool, initiativeId: string, participantId: string, canWrite: boolean, km: CanWriteKeyManager): Promise<CanWriteOutcome> {
  const dekRef = await contentDekRef(pool, initiativeId);
  if (!dekRef) return 'no_member';
  const sealed = await km.wrapDek(dekRef, JSON.stringify({ canWrite }));
  const outcome = await mutateUnlessInitiativeFrozen(pool, initiativeId, async (client) => {
    if (await isLeadRow(client, initiativeId, participantId)) return 'organizing_team' as const;
    const result = await client.query('update participants set team_can_write_enc = $3 where id = $1 and initiative_id = $2', [participantId, initiativeId, sealed]);
    return (result.rowCount ?? 0) > 0 ? ('stored' as const) : ('no_member' as const);
  });
  return outcome;
}

// What a member's app last reported, or nothing when it never reported or the value does not open.
export async function teamCanWriteOf(km: Pick<CanWriteKeyManager, 'unwrapDek'>, dekRef: string, sealed: Buffer | null): Promise<boolean | null> {
  if (!sealed) return null;
  try {
    const kept = JSON.parse(await km.unwrapDek(dekRef, sealed)) as { canWrite?: unknown };
    return typeof kept.canWrite === 'boolean' ? kept.canWrite : null;
  } catch {
    return null;
  }
}

export function parseTeamCanWrite(text: string | null): boolean | null {
  if (text === null) return null;
  try {
    const kept = JSON.parse(text) as { canWrite?: unknown };
    return typeof kept.canWrite === 'boolean' ? kept.canWrite : null;
  } catch {
    return null;
  }
}
