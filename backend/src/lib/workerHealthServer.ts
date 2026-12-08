// The health check of the notification sender and the closing process: /livez answers without touching
// anything, /readyz checks the database and Redis. GET only, and nothing else is served.
import { createServer, type Server } from 'node:http';

export interface WorkerHealthDeps {
  query: (sql: string) => Promise<unknown>;
  ping: () => Promise<unknown>;
  logger: { info: (obj: unknown, msg?: string) => void; error: (obj: unknown, msg?: string) => void };
}

const CHECK_TIMEOUT_MS = 2_000;

async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<'fulfilled' | 'rejected'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'rejected'>((resolve) => {
    timer = setTimeout(() => resolve('rejected'), ms);
  });
  try {
    const outcome = await Promise.race([promise.then(() => 'fulfilled' as const).catch(() => 'rejected' as const), timeout]);
    return outcome;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function resolveWorkerHealthPort(
  env: NodeJS.ProcessEnv,
  options: { overrideVar: string; fallback: number },
): number {
  const override = env[options.overrideVar]?.trim();
  const injected = env.K_SERVICE ? env.PORT?.trim() : undefined;
  const raw = override || injected;
  if (!raw) return options.fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `${override ? options.overrideVar : 'PORT'} must be an integer between 1 and 65535 (got ${JSON.stringify(raw)}).`,
    );
  }
  return port;
}

export interface WorkerHealthServer {
  port: number;
  close: () => Promise<void>;
}

export async function startWorkerHealthServer(
  deps: WorkerHealthDeps,
  requestedPort: number,
): Promise<WorkerHealthServer> {
  const server: Server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
      res.end(payload);
    };

    const path = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET') {
      send(405, { error: 'method_not_allowed' });
      return;
    }
    if (path === '/livez') {
      send(200, { status: 'ok' });
      return;
    }
    if (path === '/readyz' || path === '/healthz') {
      void (async () => {
        const [db, redis] = await Promise.all([
          settleWithin(Promise.resolve(deps.query('select 1')), CHECK_TIMEOUT_MS),
          settleWithin(Promise.resolve(deps.ping()), CHECK_TIMEOUT_MS),
        ]);
        const ok = db === 'fulfilled' && redis === 'fulfilled';
        send(ok ? 200 : 503, { status: ok ? 'ok' : 'degraded', db, redis });
      })();
      return;
    }
    send(404, { error: 'not_found' });
  });

  server.on('error', (err) => {
    deps.logger.error({ err }, 'worker health server error');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '0.0.0.0', () => resolve());
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : requestedPort;
  deps.logger.info({ port }, 'worker health server listening');

  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
