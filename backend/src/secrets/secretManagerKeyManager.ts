// The production key manager. Each group's keys are held in Google Cloud Secret Manager, outside the
// database, and data is encrypted with them on the server using AES-256-GCM.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { ApiKeyManager, CloseWorkerKeyManager, InitiativeDekRefs, NotificationWorkerKeyManager } from './keyManager.js';
import type { SecretStore } from './secretStore.js';
import { createBothDeks } from './createBothDeks.js';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const DEK_BYTES = 32;
// A key read from the secret store is kept in memory for at most five minutes, and at most 512 at a time.
// A key leaving memory is zeroed first.
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 512;

export class SecretManagerKeyManager implements ApiKeyManager, NotificationWorkerKeyManager, CloseWorkerKeyManager {
  private readonly cache = new Map<string, { key: Buffer; at: number; timer: ReturnType<typeof setTimeout> }>();
  private readonly pending = new Map<string, Promise<Buffer>>();

  constructor(
    private readonly store: SecretStore,
    private readonly identityHmacMaster: Buffer | null,
    private readonly now: () => number = Date.now,
    private readonly onDekCreated: (dekRef: string) => Promise<void> = async () => {},
  ) {}

  // Each operation works on its own copy of the key and zeroes that copy when it is done.
  private async withDek<T>(dekRef: string, use: (dek: Buffer) => T): Promise<T> {
    const dek = await this.loadDek(dekRef);
    try {
      return use(dek);
    } finally {
      dek.fill(0);
    }
  }

  async deriveDekSubkey(dekRef: string, info: string): Promise<Buffer> {
    return this.withDek(dekRef, (dek) =>
      Buffer.from(hkdfSync('sha256', dek, Buffer.alloc(0), Buffer.from(info, 'utf8'), 32)),
    );
  }

  // The identity fingerprint key is derived (HKDF) from the group's content key, with a separate master
  // secret as the salt, so a fingerprint can be checked only while the group's content key exists.
  async deriveIdentityKey(dekRef: string, initiativeId: string): Promise<Buffer> {
    if (!this.identityHmacMaster) {
      throw new Error(
        'deriveIdentityKey is unavailable: this key manager was built without the identity HMAC master (audit round 22 — the notification/close worker processes are not given it).',
      );
    }
    const master = this.identityHmacMaster;
    return this.withDek(dekRef, (dek) =>
      Buffer.from(hkdfSync('sha256', dek, master, Buffer.from(`identity-digest:${initiativeId}`, 'utf8'), 32)),
    );
  }

  // A group's two keys are two separate secrets, named by purpose (content or contact) so that access to
  // each can be granted separately.
  async generateInitiativeDeks(): Promise<InitiativeDekRefs> {
    const purposes = ['content', 'contact'] as const;
    let next = 0;
    const [contentDekRef, contactDekRef] = await createBothDeks(
      () => this.store.create(randomBytes(DEK_BYTES), purposes[next++]!),
      this.onDekCreated,
    );
    return { contentDekRef, contactDekRef };
  }

  async wrapDek(dekRef: string, plaintext: string): Promise<Buffer> {
    return this.withDek(dekRef, (dek) => {
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv('aes-256-gcm', dek, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    });
  }

  async unwrapDek(dekRef: string, wrapped: Buffer): Promise<string> {
    return this.withDek(dekRef, (dek) => {
      const iv = wrapped.subarray(0, IV_LENGTH);
      const authTag = wrapped.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
      const ciphertext = wrapped.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
      const decipher = createDecipheriv('aes-256-gcm', dek, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    });
  }

  async encryptBytes(dekRef: string, plaintext: Buffer): Promise<Buffer> {
    return this.withDek(dekRef, (dek) => {
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv('aes-256-gcm', dek, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    });
  }

  async decryptBytes(dekRef: string, wrapped: Buffer): Promise<Buffer> {
    return this.withDek(dekRef, (dek) => {
      const iv = wrapped.subarray(0, IV_LENGTH);
      const authTag = wrapped.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
      const ciphertext = wrapped.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
      const decipher = createDecipheriv('aes-256-gcm', dek, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    });
  }

  // Destroys the key in the secret store, then zeroes this process's cached copy.
  async destroyDek(dekRef: string): Promise<void> {
    await this.store.destroy(dekRef);
    this.evict(dekRef);
  }

  // Concurrent reads of the same key share one fetch from the secret store.
  private async loadDek(dekRef: string): Promise<Buffer> {
    this.sweepExpired();
    const cached = this.cache.get(dekRef);
    if (cached && this.now() - cached.at < CACHE_TTL_MS) return Buffer.from(cached.key);
    if (cached) this.evict(dekRef);

    const inFlight = this.pending.get(dekRef);
    if (inFlight) return Buffer.from(await inFlight);
    const fetch = this.fetchAndCache(dekRef);
    this.pending.set(dekRef, fetch);
    try {
      return Buffer.from(await fetch);
    } finally {
      this.pending.delete(dekRef);
    }
  }

  private async fetchAndCache(dekRef: string): Promise<Buffer> {
    const key = await this.store.access(dekRef);
    if (this.cache.has(dekRef)) this.evict(dekRef);
    const timer = setTimeout(() => this.evict(dekRef), CACHE_TTL_MS);
    timer.unref?.();
    this.cache.set(dekRef, { key, at: this.now(), timer });
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined && oldest !== dekRef) this.evict(oldest);
    }
    return Buffer.from(key);
  }

  private sweepExpired(): void {
    const now = this.now();
    for (const [ref, entry] of this.cache) {
      if (now - entry.at >= CACHE_TTL_MS) this.evict(ref);
    }
  }

  private evict(dekRef: string): void {
    const entry = this.cache.get(dekRef);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.key.fill(0);
    this.cache.delete(dekRef);
  }
}
