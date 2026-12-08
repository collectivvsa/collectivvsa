// Copies of the legal-request log's hashes, kept outside the database: one small object per entry, named by
// its number and hash, in a storage bucket whose retention lock lets no one change or delete it early.
// Comparing the log with these copies shows an entry rewritten, the log cut short, or an entry not copied.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface LogCopy {
  seq: number;
  entryHash: string;
}

export interface LogCopyStore {
  put(copy: LogCopy): Promise<void>;
  list(): Promise<LogCopy[]>;
}

const PREFIX = 'lawful-access-log/';
const NAME = /^lawful-access-log\/(\d{12})-([0-9a-f]{64})$/;

export function copyName(copy: LogCopy): string {
  return `${PREFIX}${String(copy.seq).padStart(12, '0')}-${copy.entryHash}`;
}

export function parseCopyName(name: string): LogCopy | null {
  const m = NAME.exec(name);
  return m ? { seq: Number(m[1]), entryHash: m[2]! } : null;
}

// The folder store, for development: one empty file per copy, named as the bucket's objects are.
export function folderCopyStore(dir: string): LogCopyStore {
  return {
    async put(copy) {
      const file = path.join(dir, copyName(copy));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '', { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'EEXIST') throw err;
      });
    },
    async list() {
      const names = await readdir(path.join(dir, PREFIX)).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return [] as string[];
        throw err;
      });
      return names.map((n) => parseCopyName(`${PREFIX}${n}`)).filter((c): c is LogCopy => c !== null);
    },
  };
}

// The bucket store: objects are created only if absent, and listed by name. Credentials come from the
// environment the tool runs in.
export async function bucketCopyStore(bucket: string): Promise<LogCopyStore> {
  const { GoogleAuth } = await import('google-auth-library');
  const client = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/devstorage.read_write'] }).getClient();
  const b = encodeURIComponent(bucket);
  return {
    async put(copy) {
      try {
        await client.request({
          url: `https://storage.googleapis.com/upload/storage/v1/b/${b}/o`,
          method: 'POST',
          params: { uploadType: 'media', name: copyName(copy), ifGenerationMatch: '0' },
          headers: { 'Content-Type': 'application/octet-stream' },
          data: '',
        });
      } catch (err) {
        if ((err as { response?: { status?: number } }).response?.status !== 412) throw err;
      }
    },
    async list() {
      const out: LogCopy[] = [];
      let pageToken: string | undefined;
      do {
        const params: Record<string, string> = { prefix: PREFIX, fields: 'items(name),nextPageToken' };
        if (pageToken) params.pageToken = pageToken;
        const { data } = await client.request<{ items?: Array<{ name: string }>; nextPageToken?: string }>({
          url: `https://storage.googleapis.com/storage/v1/b/${b}/o`,
          params,
        });
        for (const item of data.items ?? []) {
          const copy = parseCopyName(item.name);
          if (copy) out.push(copy);
        }
        pageToken = data.nextPageToken;
      } while (pageToken);
      return out;
    },
  };
}

// Where the copies go, from the tool's environment: a bucket's name in production, a folder in
// development. A legal-request tool in production refuses to start without the bucket.
export async function copyStoreFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<LogCopyStore | null> {
  const bucket = env.LAWFUL_LOG_COPY_BUCKET?.trim();
  if (bucket) return bucketCopyStore(bucket);
  const dir = env.LAWFUL_LOG_COPY_DIR?.trim();
  if (dir) return folderCopyStore(dir);
  return null;
}

function inProduction(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === 'production' || Boolean(env.CLOUD_RUN_JOB);
}

// The store a tool that writes to the legal-request log must have. In production it refuses to run
// without one, before it does anything, so no legal action is recorded without its copy.
export async function requireCopyStore(env: NodeJS.ProcessEnv = process.env): Promise<LogCopyStore | null> {
  const store = await copyStoreFromEnv(env);
  if (!store && inProduction(env)) {
    throw new Error('LAWFUL_LOG_COPY_BUCKET is not set: a legal-request tool may not write to the log without its copies.');
  }
  return store;
}

async function chainedEntries(db: Queryable): Promise<LogCopy[]> {
  const { rows } = await db.query<{ seq: string; entry_hash: string }>(
    'select seq, entry_hash from lawful_access_log where entry_hash is not null order by seq',
  );
  return rows.map((row) => ({ seq: Number(row.seq), entryHash: row.entry_hash }));
}

// Copies every chained entry of the log that has no copy yet. Returns how many it copied.
export async function copyLawfulAccessLog(db: Queryable, store: LogCopyStore): Promise<number> {
  const have = new Set((await store.list()).map((c) => `${c.seq}:${c.entryHash}`));
  let copied = 0;
  for (const copy of await chainedEntries(db)) {
    if (have.has(`${copy.seq}:${copy.entryHash}`)) continue;
    await store.put(copy);
    copied++;
  }
  return copied;
}

// The log compared with its copies, for the checker.
export async function checkCopies(db: Queryable, store: LogCopyStore): Promise<CopyComparison> {
  return compareWithCopies(await chainedEntries(db), await store.list());
}

// Run by each tool that writes to the log, once its own work is done. A copy that fails does not undo the
// action, which is already logged: the tool says so and ends with an error, and the copy can be made later.
export async function copyAfterAction(db: Queryable, store: LogCopyStore | null): Promise<void> {
  if (!store) {
    console.log('Legal-request log copies: none made (no copy store is set, which only development allows).');
    return;
  }
  try {
    const copied = await copyLawfulAccessLog(db, store);
    console.log(`Legal-request log copies: ${copied} new entr${copied === 1 ? 'y' : 'ies'} copied.`);
  } catch (err) {
    console.error(
      'THE ACTION IS DONE AND LOGGED, BUT ITS COPY FAILED:',
      err instanceof Error ? err.message : 'unknown error',
      '\nRun copy-lawful-access-log to make it. verify-lawful-access-log lists the entry as not copied until then.',
    );
    process.exitCode = 1;
  }
}

export interface CopyComparison {
  rewritten: number[];
  missingFromLog: number[];
  notCopied: number[];
}

// Compares the log's chained entries with the copies. Only the last of the three findings, an entry not
// copied, can come from a copy merely not made yet; the other two mean the log changed after it was copied.
export function compareWithCopies(entries: LogCopy[], copies: LogCopy[]): CopyComparison {
  const byNumber = new Map<number, Set<string>>();
  for (const c of copies) {
    const set = byNumber.get(c.seq) ?? new Set<string>();
    set.add(c.entryHash);
    byNumber.set(c.seq, set);
  }
  const inLog = new Map(entries.map((e) => [e.seq, e.entryHash]));
  const rewritten: number[] = [];
  const notCopied: number[] = [];
  for (const e of entries) {
    const made = byNumber.get(e.seq);
    if (!made) notCopied.push(e.seq);
    else if (!made.has(e.entryHash) || made.size > 1) rewritten.push(e.seq);
  }
  const missingFromLog = [...byNumber.keys()].filter((seq) => !inLog.has(seq)).sort((a, b) => a - b);
  return { rewritten, missingFromLog, notCopied };
}
