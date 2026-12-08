// Writes an export's payload as it is produced, byte for byte as JSON.stringify would, and computes its
// SHA-256 over exactly the bytes written.
import { createHash, type Hash } from 'node:crypto';

export type PayloadSink = (chunk: string) => void;

export interface RowEmitter {
  (row: unknown): void;
}

export interface PayloadWriter {
  begin(): void;
  field(key: string, value: unknown): void;
  rows(key: string, produce: (emit: RowEmitter) => Promise<void>): Promise<number>;
  object(key: string, produce: (nested: NestedWriter) => Promise<void>): Promise<void>;
  end(): void;
  digest(): string;
}

export interface NestedWriter {
  rows(key: string, produce: (emit: RowEmitter) => Promise<void>): Promise<number>;
}

function assertDefined(key: string, value: unknown): void {
  if (value === undefined) {
    throw new Error(
      `lawful export: refusing to write payload key '${key}' with an undefined value. JSON.stringify ` +
        'would have omitted the key entirely, so writing it would change the artifact AND its digest.',
    );
  }
}

export function createPayloadWriter(sink: PayloadSink): PayloadWriter {
  const hash: Hash = createHash('sha256');
  const put = (chunk: string) => {
    hash.update(chunk);
    sink(chunk);
  };
  const needsComma: boolean[] = [];
  const separate = () => {
    if (needsComma[needsComma.length - 1]) put(',');
    needsComma[needsComma.length - 1] = true;
  };

  const streamArray = async (key: string, produce: (emit: RowEmitter) => Promise<void>): Promise<number> => {
    separate();
    put(`${JSON.stringify(key)}:[`);
    let count = 0;
    const emit: RowEmitter = (row) => {
      assertDefined(`${key}[${count}]`, row);
      put((count ? ',' : '') + JSON.stringify(row));
      count += 1;
    };
    await produce(emit);
    put(']');
    return count;
  };

  return {
    begin() {
      needsComma.push(false);
      put('{');
    },
    field(key, value) {
      assertDefined(key, value);
      separate();
      put(`${JSON.stringify(key)}:${JSON.stringify(value)}`);
    },
    rows: streamArray,
    async object(key, produce) {
      separate();
      put(`${JSON.stringify(key)}:{`);
      needsComma.push(false);
      await produce({ rows: streamArray });
      needsComma.pop();
      put('}');
    },
    end() {
      put('}');
      needsComma.pop();
    },
    digest() {
      return hash.digest('hex');
    },
  };
}

// Reads a table 500 rows at a time, each page starting after the last row of the one before.
export const EXPORT_PAGE_SIZE = 500;

export async function forEachPage<T>(
  page: (last: T | null, size: number) => Promise<T[]>,
  onRow: (row: T) => Promise<void> | void,
  size = EXPORT_PAGE_SIZE,
): Promise<void> {
  let last: T | null = null;
  for (;;) {
    const rows = await page(last, size);
    for (const row of rows) await onRow(row);
    if (rows.length < size) return;
    last = rows[rows.length - 1] ?? null;
    if (last === null) return;
  }
}
