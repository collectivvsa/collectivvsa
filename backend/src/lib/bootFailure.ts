// When a process cannot start, writes the reason to its log and to standard error, then exits.
import type { Logger } from 'pino';

export function failToBoot(log: Pick<Logger, 'fatal'> | null, err: unknown): never {
  log?.fatal({ err }, 'failed to start');
  console.error('FATAL: this process could not start.');
  console.error(err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : err);
  process.exit(1);
}
