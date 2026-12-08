// Confirming a code-only membership later with a work account. The proof runs without the member's session
// and what is signed is blinded, so the request names no seat. The phone attaches the token to its seat
// later.
import type { Pool, PoolClient } from 'pg';
import type { Initiative } from '../initiatives/repository.js';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import { ACCEPTED_MODULUS_BYTES, BlindSignInputError, blindSign } from './blind.js';
import { isAcceptedEpoch } from './epoch.js';
import { getOrCreateEpochKey } from './keys.js';

type Queryable = Pool | PoolClient;
type KeyCrypto = Pick<ApiKeyManager, 'wrapDek'> & Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export function membershipVerifyOpen(initiative: Pick<Initiative, 'verificationMethod'>): boolean {
  return initiative.verificationMethod !== 'in_person';
}

// An account that verified a membership cannot also join with a sign-in.
export async function membershipAlreadyVerified(db: Queryable, initiativeId: string, digest: string): Promise<boolean> {
  const { rows } = await db.query('select 1 from confirmed_identities where initiative_id = $1 and digest = $2', [initiativeId, digest]);
  return rows.length > 0;
}

export function decodeBlinded(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const buf = Buffer.from(value, 'base64url');
  return ACCEPTED_MODULUS_BYTES.includes(buf.length) ? buf : null;
}

export type MembershipVerifyResult =
  | { outcome: 'signed'; epoch: number; signature: string }
  | { outcome: 'used' }
  | { outcome: 'frozen' }
  | { outcome: 'invalid' };

// Only after the proof: records the account's identity fingerprint, refused if a seat joined with it or it
// was used before, and signs, all in one transaction.
export async function verifyMembershipAndSign(
  db: Pool,
  km: KeyCrypto,
  initiative: Pick<Initiative, 'id' | 'contentDekRef'>,
  digest: string,
  epoch: number,
  blinded: Buffer,
): Promise<MembershipVerifyResult> {
  if (!isAcceptedEpoch(epoch)) return { outcome: 'invalid' };
  const client = await db.connect();
  try {
    await client.query('begin');
    const { rows: guard } = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
      'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for share',
      [initiative.id],
    );
    const g = guard[0];
    if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
      await client.query('rollback');
      return { outcome: 'frozen' };
    }
    const { rows: seat } = await client.query('select 1 from participants where initiative_id = $1 and identity_digest = $2', [
      initiative.id,
      digest,
    ]);
    if (seat.length > 0) {
      await client.query('rollback');
      return { outcome: 'used' };
    }
    const recorded = await client.query(
      'insert into confirmed_identities (initiative_id, digest) values ($1, $2) on conflict do nothing',
      [initiative.id, digest],
    );
    if ((recorded.rowCount ?? 0) === 0) {
      await client.query('rollback');
      return { outcome: 'used' };
    }
    const key = await getOrCreateEpochKey(client, initiative, epoch, 'vouch', km);
    let signature: Buffer;
    try {
      signature = blindSign(key.privateKeyDer, key.publicKeyDer, blinded);
    } catch (err) {
      await client.query('rollback');
      if (err instanceof BlindSignInputError) return { outcome: 'invalid' };
      throw err;
    }
    await client.query('commit');
    return { outcome: 'signed', epoch, signature: signature.toString('base64url') };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
