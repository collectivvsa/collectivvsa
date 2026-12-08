// Opens the database connection pool. In production, a network connection uses TLS and checks the server
// certificate by default. A connection through a local Unix socket does not use TLS.
import { Client, Pool, type PoolConfig } from 'pg';
import { parse as parseConnectionString } from 'pg-connection-string';
import { createWorkerLogger } from '../lib/logger.js';

export interface PoolLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

let defaultPoolLogger: PoolLogger | null = null;
function poolLogger(): PoolLogger {
  defaultPoolLogger ??= createWorkerLogger('db-pool');
  return defaultPoolLogger;
}

function isUnixSocket(databaseUrl: string): boolean {
  const host = parseConnectionString(databaseUrl).host?.trim();
  return host !== undefined && host.startsWith('/');
}

// Asks the database driver which TLS settings it will actually use, since settings written into the
// connection address override the ones passed beside it.
function meetsRequiredTls(options: PoolConfig, required: { rejectUnauthorized: boolean }): boolean {
  const actual: unknown = (new Client(options) as unknown as { ssl: unknown }).ssl;
  if (actual === true) return true;
  if (typeof actual !== 'object' || actual === null) return false;
  return !required.rejectUnauthorized || (actual as { rejectUnauthorized?: unknown }).rejectUnauthorized !== false;
}

// Each pool holds at most 20 connections, and the database stops any single query after 15 seconds.
export function createPool(databaseUrl: string, log: PoolLogger = poolLogger()): Pool {
  const ssl =
    process.env.NODE_ENV === 'production' && !isUnixSocket(databaseUrl)
      ? { rejectUnauthorized: process.env.DATABASE_SSL_NO_VERIFY !== 'true' }
      : undefined;
  const options: PoolConfig = {
    connectionString: databaseUrl,
    ...(ssl ? { ssl } : {}),
    max: 20,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
  };
  // Refuses to open the pool when settings in the connection address weaken the required TLS. The error
  // message leaves out the address, since it carries the password.
  if (ssl && !meetsRequiredTls(options, ssl)) {
    throw new Error(
      'Refusing to open a production database pool over TCP without verified TLS: the connection ' +
        "string's own TLS parameters (sslmode, ssl, uselibpqcompat) override the setting this process " +
        'enforces, and they weaken it. Remove them from the URL. DATABASE_SSL_NO_VERIFY=true is the ' +
        'supported way to skip certificate verification; nothing turns TLS off in production.',
    );
  }
  const pool = new Pool(options);

  // A lost connection is logged once as a warning, through a logger that drops the database error fields
  // that can hold stored values. The pool drops it and connects again when needed, and the process keeps
  // running.
  pool.on('connect', (client) => {
    let reported = false;
    client.on('error', (err) => {
      if (reported) return;
      reported = true;
      log.warn({ err }, 'database connection lost; the pool discards it and reconnects on demand');
    });
  });
  pool.on('error', () => {
  });
  return pool;
}
