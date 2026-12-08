// Each group key is its own secret in Google Cloud Secret Manager. This file creates, reads and destroys
// those secrets.
import { randomUUID } from 'node:crypto';

export type DekPurpose = 'content' | 'contact';

export interface SecretStore {
  create(payload: Buffer, purpose: DekPurpose): Promise<string>;
  access(ref: string): Promise<Buffer>;
  destroy(ref: string): Promise<void>;
}

// A read-only view of the store for the legal-request tools: creating or destroying a key throws.
export function readOnlySecretStore(store: SecretStore): SecretStore {
  return {
    access: (ref) => store.access(ref),
    async create(_payload: Buffer, _purpose: DekPurpose) {
      throw new Error('read-only SecretStore: create is not permitted on the compliance/export path');
    },
    async destroy() {
      throw new Error(
        'read-only SecretStore: destroy is not permitted on the compliance/export path — a legal hold must never shred keys (spoliation)',
      );
    },
  };
}

// When a key is destroyed, only "already gone" counts as success. Any other error is passed on, so a
// failed destruction is never taken for a completed one.
function isAlreadyGoneError(err: unknown): boolean {
  const code = (err as { code?: number } | null | undefined)?.code;
  return code === 5
    || code === 9 ;
}

// New keys are stored in a single US region.
export const DEK_LOCATION = 'us-central1';

interface GcpSecretManagerClient {
  createSecret(req: unknown): Promise<[{ name?: string | null }]>;
  addSecretVersion(req: unknown): Promise<[{ name?: string | null }]>;
  accessSecretVersion(req: unknown): Promise<[{ payload?: { data?: Uint8Array | string | null } | null }]>;
  destroySecretVersion(req: unknown): Promise<unknown>;
  deleteSecret(req: unknown): Promise<unknown>;
}

// Each secret's name carries this deployment's name and the key's purpose, so access can be granted per
// deployment and per purpose.
export async function createGcpSecretManagerStore(
  projectId: string,
  namespace: string,
): Promise<SecretStore> {
  if (!namespace.trim()) {
    throw new Error('createGcpSecretManagerStore needs this deployment\'s namespace (config.queuePrefix).');
  }
  const mod = (await import('@google-cloud/secret-manager' as string)) as {
    SecretManagerServiceClient: new () => GcpSecretManagerClient;
  };
  const client = new mod.SecretManagerServiceClient();
  const parent = `projects/${projectId}`;

  return {
    async create(payload, purpose) {
      const [secret] = await client.createSecret({
        parent,
        secretId: `${namespace}-${purpose}-dek-${randomUUID()}`,
        secret: { replication: { userManaged: { replicas: [{ location: DEK_LOCATION }] } } },
      });
      if (!secret.name) throw new Error('Secret Manager createSecret returned no name');
      const [version] = await client.addSecretVersion({ parent: secret.name, payload: { data: payload } });
      if (!version.name) throw new Error('Secret Manager addSecretVersion returned no name');
      return version.name;
    },
    async access(ref) {
      const [res] = await client.accessSecretVersion({ name: ref });
      const data = res.payload?.data;
      if (data == null) throw new Error(`Secret ${ref} has no payload (destroyed or absent)`);
      return typeof data === 'string' ? Buffer.from(data, 'base64') : Buffer.from(data);
    },
    // Destroying a key destroys its secret version, which holds the key itself, then deletes the empty
    // secret. If that last step fails, it is logged and the close goes on.
    async destroy(ref) {
      try {
        await client.destroySecretVersion({ name: ref });
      } catch (err) {
        if (!isAlreadyGoneError(err)) throw err;
      }
      const secretName = ref.replace(/\/versions\/[^/]+$/, '');
      try {
        await client.deleteSecret({ name: secretName });
      } catch (err) {
        if (!isAlreadyGoneError(err)) {
          const code = (err as { code?: number } | null | undefined)?.code;
          console.warn(
            `[secret-store] DEK version destroyed but its empty container could not be deleted (code ${code ?? '?'}); leaving it — the key material is already shredded`,
          );
        }
      }
    },
  };
}
