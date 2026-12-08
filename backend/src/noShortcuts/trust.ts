// The keyed digests a nomination is stored under. Who named whom is held only encrypted, and each digest
// is an HMAC-SHA-256 under a key derived from the group's content key.
import { createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface TrustKeyManager {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

const TRUST_INDEX_INFO = 'trust-nominations-v1';

export function trustKey(km: TrustKeyManager, dekRef: string): Promise<Buffer> {
  return km.deriveDekSubkey(dekRef, TRUST_INDEX_INFO);
}

export function memberDigest(key: Buffer, participantId: string): string {
  return createHmac('sha256', key).update(`member:${participantId}`).digest('hex');
}

export function pairDigest(key: Buffer, nominatorId: string, nomineeId: string): string {
  return createHmac('sha256', key).update(`pair:${nominatorId}:${nomineeId}`).digest('hex');
}

// Deletes every nomination a member made or received, as they leave.
export async function deleteTrustForMember(client: Queryable, km: TrustKeyManager, participantId: string): Promise<void> {
  const { rows } = await client.query<{ initiative_id: string; content_dek_ref: string }>(
    'select p.initiative_id, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id where p.id = $1',
    [participantId],
  );
  const row = rows[0];
  if (!row) return;
  const digest = memberDigest(await trustKey(km, row.content_dek_ref), participantId);
  await client.query('delete from trust_nominations where initiative_id = $1 and (nominator_digest = $2 or nominee_digest = $2)', [
    row.initiative_id,
    digest,
  ]);
}
