// Asks Microsoft's public discovery endpoint, from the server, whether a domain belongs to a Microsoft
// tenant, to help an organizer pick a sign-in method. Advisory only. A clear answer is cached in Redis for
// a day by domain.
import type { Redis } from 'ioredis';

const DISCOVERY_TIMEOUT_MS = 4000;
const CACHE_TTL_SECONDS = 24 * 60 * 60;
const CACHE_PREFIX = 'sso-discovery:entra:';

export type EntraLookup = boolean | null;

const DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function isLookupableDomain(domain: string): boolean {
  return domain.length <= 253 && DOMAIN.test(domain);
}

export async function lookupEntraTenant(
  redis: Redis,
  rawDomain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EntraLookup> {
  const domain = rawDomain.trim().toLowerCase();
  if (!isLookupableDomain(domain)) return null;

  const key = `${CACHE_PREFIX}${domain}`;
  const cached = await redis.get(key);
  if (cached === '1') return true;
  if (cached === '0') return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  try {
    const res = await fetchImpl(
      `https://login.microsoftonline.com/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`,
      { signal: controller.signal },
    );
    if (res.status === 200) {
      await redis.set(key, '1', 'EX', CACHE_TTL_SECONDS);
      return true;
    }
    if (res.status === 400) {
      await redis.set(key, '0', 'EX', CACHE_TTL_SECONDS);
      return false;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
