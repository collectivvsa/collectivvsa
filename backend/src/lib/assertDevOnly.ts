// A guard for development helpers that read live secrets: they run only when NODE_ENV is exactly
// development and every database and Redis address they would reach is on this machine.
export function assertDevOnly(opts: { purpose: string; localResourceUrls: string[] }): void {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error(
      `Refusing to ${opts.purpose}: NODE_ENV must be explicitly "development" ` +
        `(got ${JSON.stringify(process.env.NODE_ENV ?? '<unset>')}). This dev-only helper reads live ` +
        'secrets, so an unset or non-development NODE_ENV fails closed.',
    );
  }
  for (const url of opts.localResourceUrls) {
    assertLoopbackTarget(url, opts.purpose);
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function assertLoopbackTarget(url: string, purpose: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw notLocalError(purpose, url);
  }
  const candidates: string[] = [];
  if (parsed.hostname !== '') candidates.push(parsed.hostname);
  for (const key of ['host', 'hostaddr']) {
    const override = parsed.searchParams.get(key);
    if (override) candidates.push(override);
  }
  if (candidates.length === 0) {
    candidates.push(process.env.PGHOSTADDR || process.env.PGHOST || 'localhost');
  }
  for (const host of candidates) {
    if (!isLocalHost(host)) throw notLocalError(purpose, host);
  }
}

function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h.startsWith('/')) return true;
  if (LOOPBACK_HOSTS.has(h)) return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

function notLocalError(purpose: string, host: string): Error {
  return new Error(
    `Refusing to ${purpose}: target host ${JSON.stringify(host)} is not loopback. This helper only runs ` +
      'against a LOCAL dev database/Redis (localhost / 127.x / ::1 / a unix socket), never a remote or ' +
      'production resource — including via a pg "?host="/"?hostaddr=" override.',
  );
}
