// Logs an error from a Redis connection or a job queue as one warning: which connection, the error's name
// and code, and its first line with any UUID replaced. Never the command it was running.
import { createWorkerLogger } from './logger.js';

export interface ConnectionErrorLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

interface ErrorEmitter {
  on(event: 'error', listener: (err: Error) => void): unknown;
}

const ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const MAX_MESSAGE_CHARS = 200;

// Keeps only the error's name, code, system call and first line, with UUIDs replaced.
export function describeConnectionError(err: unknown): Record<string, string> {
  if (!(err instanceof Error)) return { errorName: typeof err };
  const out: Record<string, string> = { errorName: err.name };
  const { code, syscall } = err as Error & { code?: unknown; syscall?: unknown };
  if (typeof code === 'string' || typeof code === 'number') out.code = String(code);
  if (typeof syscall === 'string') out.syscall = syscall;
  const firstLine = (err.message.split('\n')[0] ?? '').replace(ID_PATTERN, '<id>');
  out.message = firstLine.length > MAX_MESSAGE_CHARS ? `${firstLine.slice(0, MAX_MESSAGE_CHARS)}...` : firstLine;
  return out;
}

let defaultLogger: ConnectionErrorLogger | null = null;
function connectionLogger(): ConnectionErrorLogger {
  defaultLogger ??= createWorkerLogger('connection');
  return defaultLogger;
}

export function logConnectionErrors<T extends ErrorEmitter>(
  target: T,
  connection: string,
  log: ConnectionErrorLogger = connectionLogger(),
): T {
  target.on('error', (err: Error) => {
    log.warn({ connection, ...describeConnectionError(err) }, 'redis or queue error');
  });
  return target;
}
