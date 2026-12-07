import { randomUUID } from 'node:crypto';

export type DekPurpose = 'content' | 'contact';

export interface SecretStore {
  create(payload: Buffer, purpose: DekPurpose): Promise<string>;
  access(ref: string): Promise<Buffer>;
  destroy(ref: string): Promise<void>;
}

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

function isAlreadyGoneError(err: unknown): boolean {
  const code = (err as { code?: number } | null | undefined)?.code;
  return code === 5
    || code === 9 ;
}

export const DEK_LOCATION = 'us-central1';

interface GcpSecretManagerClient {
  createSecret(req: unknown): Promise<[{ name?: string | null }]>;
  addSecretVersion(req: unknown): Promise<[{ name?: string | null }]>;
  accessSecretVersion(req: unknown): Promise<[{ payload?: { data?: Uint8Array | string | null } | null }]>;
  destroySecretVersion(req: unknown): Promise<unknown>;
  deleteSecret(req: unknown): Promise<unknown>;
}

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
