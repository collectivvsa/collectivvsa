// The signing keys for vouches and join passes.
import type { Pool, PoolClient } from 'pg';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import { generateBlindKeyPair } from './blind.js';
import { currentEpoch, oldestAcceptedEpoch } from './epoch.js';

type Queryable = Pool | PoolClient;
type KeyCrypto = Pick<ApiKeyManager, 'wrapDek'> & Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export type KeyPurpose = 'vouch' | 'join_pass';

export interface EpochKeyPair {
  publicKeyDer: Buffer;
  privateKeyDer: Buffer;
}

// One key pair per group, week and purpose, made on first use. The private key is stored encrypted with
// the group's content key, so it is unreadable once the group's keys are destroyed.
export async function getOrCreateEpochKey(
  db: Queryable,
  initiative: { id: string; contentDekRef: string },
  epoch: number,
  purpose: KeyPurpose,
  km: KeyCrypto,
): Promise<EpochKeyPair> {
  const existing = await readEpochKey(db, initiative, epoch, purpose, km);
  if (existing) return existing;
  const fresh = await generateBlindKeyPair();
  const privateEnc = await km.wrapDek(initiative.contentDekRef, fresh.privateKeyDer.toString('base64'));
  await db.query(
    `insert into vouch_keys (initiative_id, epoch, purpose, public_key, private_key_enc)
     values ($1, $2, $3, $4, $5) on conflict (initiative_id, epoch, purpose) do nothing`,
    [initiative.id, epoch, purpose, fresh.publicKeyDer, privateEnc],
  );
  const stored = await readEpochKey(db, initiative, epoch, purpose, km);
  if (!stored) throw new Error('vouch key vanished after insert');
  return stored;
}

async function readEpochKey(
  db: Queryable,
  initiative: { id: string; contentDekRef: string },
  epoch: number,
  purpose: KeyPurpose,
  km: KeyCrypto,
): Promise<EpochKeyPair | null> {
  const { rows } = await db.query<{ public_key: Buffer; private_key_enc: Buffer }>(
    'select public_key, private_key_enc from vouch_keys where initiative_id = $1 and epoch = $2 and purpose = $3',
    [initiative.id, epoch, purpose],
  );
  const row = rows[0];
  if (!row) return null;
  const privateB64 = await km.unwrapDek(initiative.contentDekRef, row.private_key_enc);
  return { publicKeyDer: row.public_key, privateKeyDer: Buffer.from(privateB64, 'base64') };
}

export async function readPublicKey(db: Queryable, initiativeId: string, epoch: number, purpose: KeyPurpose): Promise<Buffer | null> {
  const { rows } = await db.query<{ public_key: Buffer }>(
    'select public_key from vouch_keys where initiative_id = $1 and epoch = $2 and purpose = $3',
    [initiativeId, epoch, purpose],
  );
  return rows[0]?.public_key ?? null;
}

export interface PublishedEpochKeys {
  epoch: number;
  vouch: string | null;
  joinPass: string | null;
}

// Every caller gets the same list of public keys, so no one can be handed a key of their own and
// recognized by it later.
export async function publishedKeys(db: Queryable, initiativeId: string, now: number = Date.now()): Promise<PublishedEpochKeys[]> {
  const { rows } = await db.query<{ epoch: number; purpose: KeyPurpose; public_key: Buffer }>(
    `select epoch, purpose, public_key from vouch_keys
      where initiative_id = $1 and epoch between $2 and $3 order by epoch`,
    [initiativeId, oldestAcceptedEpoch(now), currentEpoch(now)],
  );
  const byEpoch = new Map<number, PublishedEpochKeys>();
  for (const r of rows) {
    const entry = byEpoch.get(r.epoch) ?? { epoch: r.epoch, vouch: null, joinPass: null };
    if (r.purpose === 'vouch') entry.vouch = r.public_key.toString('base64');
    else entry.joinPass = r.public_key.toString('base64');
    byEpoch.set(r.epoch, entry);
  }
  return [...byEpoch.values()];
}
