// The key manager for development: a group's keys are kept in a database table instead of the cloud
// secret store. It refuses to run in production.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Config } from '../config.js';
import type { ApiKeyManager, CloseWorkerKeyManager, InitiativeDekRefs, NotificationWorkerKeyManager } from './keyManager.js';
import { createBothDeks } from './createBothDeks.js';
import { currentDekCache, evictDekFromRequestCaches } from './requestDekCache.js';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export class DevKeyManager implements ApiKeyManager, NotificationWorkerKeyManager, CloseWorkerKeyManager {
  constructor(
    private readonly pool: Pool,
    private readonly masterSecret: Buffer,
    private readonly onDekCreated: (dekRef: string) => Promise<void> = async () => {},
  ) {}

  async deriveDekSubkey(dekRef: string, info: string): Promise<Buffer> {
    const dek = await this.loadActiveDek(dekRef);
    return Buffer.from(hkdfSync('sha256', dek, Buffer.alloc(0), Buffer.from(info, 'utf8'), 32));
  }

  async deriveIdentityKey(dekRef: string, initiativeId: string): Promise<Buffer> {
    const dek = await this.loadActiveDek(dekRef);
    return Buffer.from(
      hkdfSync('sha256', dek, this.masterSecret, Buffer.from(`identity-digest:${initiativeId}`, 'utf8'), 32),
    );
  }

  async generateInitiativeDeks(): Promise<InitiativeDekRefs> {
    const [contentDekRef, contactDekRef] = await createBothDeks(() => this.createDek(), this.onDekCreated);
    return { contentDekRef, contactDekRef };
  }

  private async createDek(): Promise<string> {
    const id = randomUUID();
    const dek = randomBytes(32);
    await this.pool.query('insert into dev_key_manager_deks (id, dek) values ($1, $2)', [id, dek]);
    return id;
  }

  async wrapDek(kmsDekId: string, plaintext: string): Promise<Buffer> {
    const dek = await this.loadActiveDek(kmsDekId);
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  async unwrapDek(kmsDekId: string, wrapped: Buffer): Promise<string> {
    const dek = await this.loadActiveDek(kmsDekId);
    const iv = wrapped.subarray(0, IV_LENGTH);
    const authTag = wrapped.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = wrapped.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }

  async encryptBytes(kmsDekId: string, plaintext: Buffer): Promise<Buffer> {
    const dek = await this.loadActiveDek(kmsDekId);
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  }

  async decryptBytes(kmsDekId: string, wrapped: Buffer): Promise<Buffer> {
    const dek = await this.loadActiveDek(kmsDekId);
    const iv = wrapped.subarray(0, IV_LENGTH);
    const authTag = wrapped.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = wrapped.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  // Destroying a key erases it from the table and drops it from the current request's cache.
  async destroyDek(kmsDekId: string): Promise<void> {
    try {
      const { rows } = await this.pool.query<{ destroyed_at: Date | null }>(
        'select destroyed_at from dev_key_manager_deks where id = $1',
        [kmsDekId],
      );
      const row = rows[0];
      if (!row) {
        throw new Error(`No DEK found for id ${kmsDekId}`);
      }
      if (row.destroyed_at) {
        return;
      }
      await this.pool.query(
        'update dev_key_manager_deks set dek = null, destroyed_at = now() where id = $1',
        [kmsDekId],
      );
    } finally {
      evictDekFromRequestCaches(kmsDekId);
    }
  }

  // A key read during a web request is reused only within that request.
  private async loadActiveDek(kmsDekId: string): Promise<Buffer> {
    const cache = currentDekCache(this);
    const cached = cache?.get(kmsDekId);
    if (cached) return cached;

    const load = (async () => {
      const { rows } = await this.pool.query<{ dek: Buffer | null }>(
        'select dek from dev_key_manager_deks where id = $1',
        [kmsDekId],
      );
      const row = rows[0];
      if (!row || row.dek === null) {
        throw new Error(`DEK ${kmsDekId} is destroyed or does not exist`);
      }
      return row.dek;
    })();
    cache?.set(kmsDekId, load);
    load.catch(() => {
      if (cache?.get(kmsDekId) === load) cache.delete(kmsDekId);
    });
    return load;
  }
}

// Builds the development key manager. It refuses production, and a missing or short master secret.
export function createDevKeyManager(
  pool: Pool,
  config: Config,
  onDekCreated?: (dekRef: string) => Promise<void>,
): DevKeyManager {
  if (config.isProduction) {
    throw new Error(
      'DevKeyManager must never run in production — wire up the real KMS-backed KeyManager instead.',
    );
  }

  const secretHex = process.env.DEV_KMS_MASTER_SECRET;
  if (!secretHex) {
    throw new Error(
      'Missing DEV_KMS_MASTER_SECRET. Generate one with: ' +
        `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
    );
  }

  const masterSecret = Buffer.from(secretHex, 'hex');
  if (masterSecret.length < 32) {
    throw new Error('DEV_KMS_MASTER_SECRET must decode to at least 32 bytes of hex.');
  }

  return new DevKeyManager(pool, masterSecret, onDekCreated);
}
