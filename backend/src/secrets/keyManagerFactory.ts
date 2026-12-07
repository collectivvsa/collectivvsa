import type { Pool } from 'pg';
import type { Config } from '../config.js';
import type { ApiKeyManager, CloseWorkerKeyManager, NotificationWorkerKeyManager } from './keyManager.js';
import type { DekUnwrapper } from '../compliance/exportFrozenInitiative.js';
import { createDevKeyManager } from './devKeyManager.js';
import { noteUnclaimedDeks } from './unclaimedDeks.js';

export type FullKeyManager = ApiKeyManager & NotificationWorkerKeyManager & CloseWorkerKeyManager;

export type KeyManagerRole = 'api' | 'notification' | 'close';

function narrowKeyManager(km: FullKeyManager, role: KeyManagerRole): FullKeyManager {
  const denied =
    (name: string) =>
    (): Promise<never> =>
      Promise.reject(new Error(`key manager: '${name}' is not permitted in the ${role} process (audit M7 runtime role guard)`));
  const bound: FullKeyManager = {
    deriveDekSubkey: km.deriveDekSubkey.bind(km),
    deriveIdentityKey: km.deriveIdentityKey.bind(km),
    generateInitiativeDeks: km.generateInitiativeDeks.bind(km),
    wrapDek: km.wrapDek.bind(km),
    encryptBytes: km.encryptBytes.bind(km),
    decryptBytes: km.decryptBytes.bind(km),
    unwrapDek: km.unwrapDek.bind(km),
    destroyDek: km.destroyDek.bind(km),
  };
  const allowed: Record<KeyManagerRole, ReadonlySet<keyof FullKeyManager>> = {
    api: new Set([
      'deriveDekSubkey',
      'deriveIdentityKey',
      'generateInitiativeDeks',
      'wrapDek',
      'encryptBytes',
      'decryptBytes',
      'unwrapDek',
    ]),
    notification: new Set(['unwrapDek']),
    close: new Set(['destroyDek']),
  };
  const ok = allowed[role];
  for (const name of Object.keys(bound) as (keyof FullKeyManager)[]) {
    if (!ok.has(name)) (bound as unknown as Record<string, unknown>)[name] = denied(name);
  }
  return bound;
}

export async function createKeyManager(pool: Pool, config: Config, role: KeyManagerRole): Promise<FullKeyManager> {
  let km: FullKeyManager;
  const noteDek = (dekRef: string): Promise<void> => noteUnclaimedDeks(pool, [dekRef]);
  if (config.keyManagerProvider === 'gcp-kms') {
    if (!config.gcpKms) {
      throw new Error('KEY_MANAGER=gcp-kms requires GCP_PROJECT_ID + IDENTITY_HMAC_MASTER (see .env.example).');
    }
    const { SecretManagerKeyManager } = await import('./secretManagerKeyManager.js');
    const { createGcpSecretManagerStore } = await import('./secretStore.js');
    const store = await createGcpSecretManagerStore(config.gcpKms.projectId, config.queuePrefix);
    const identityHmacMaster = role === 'api' ? config.gcpKms.identityHmacMaster : null;
    km = new SecretManagerKeyManager(store, identityHmacMaster, Date.now, noteDek);
  } else {
    km = createDevKeyManager(pool, config, noteDek);
  }
  return narrowKeyManager(km, role);
}

export type ComplianceKeyManager = DekUnwrapper & Pick<ApiKeyManager, 'deriveIdentityKey' | 'deriveDekSubkey'>;

export async function createComplianceKeyManager(pool: Pool, config: Config): Promise<ComplianceKeyManager> {
  if (config.keyManagerProvider === 'gcp-kms') {
    if (!config.gcpKms) {
      throw new Error('KEY_MANAGER=gcp-kms requires GCP_PROJECT_ID + IDENTITY_HMAC_MASTER (see .env.example).');
    }
    const { SecretManagerKeyManager } = await import('./secretManagerKeyManager.js');
    const { createGcpSecretManagerStore, readOnlySecretStore } = await import('./secretStore.js');
    const store = readOnlySecretStore(await createGcpSecretManagerStore(config.gcpKms.projectId, config.queuePrefix));
    return new SecretManagerKeyManager(store, config.gcpKms.identityHmacMaster);
  }
  return createDevKeyManager(pool, config);
}
