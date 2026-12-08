// Accepts a message signed with a Microsoft 365 tenant's onmicrosoft.com name when Microsoft's public
// discovery document names the same tenant for the group's domain. Asked from the server, and not cached.
import { isLookupableDomain } from '../sso/entraDiscovery.js';

const TIMEOUT_MS = 4000;
const TENANT_IN_ISSUER = /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0\/?$/i;

export type TenantLookup = (domain: string) => Promise<string | null>;

export function createTenantLookup(fetchImpl: typeof fetch = fetch): TenantLookup {
  return async (rawDomain) => {
    const domain = rawDomain.trim().toLowerCase();
    if (!isLookupableDomain(domain)) return null;
    try {
      const res = await fetchImpl(
        `https://login.microsoftonline.com/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`,
        { signal: AbortSignal.timeout(TIMEOUT_MS) },
      );
      if (res.status !== 200) return null;
      const issuer = ((await res.json()) as { issuer?: unknown }).issuer;
      const m = typeof issuer === 'string' ? TENANT_IN_ISSUER.exec(issuer) : null;
      return m ? m[1]!.toLowerCase() : null;
    } catch {
      return null;
    }
  };
}

export async function sameMicrosoftTenant(signingDomain: string, groupDomain: string, lookup: TenantLookup): Promise<boolean> {
  if (!signingDomain.endsWith('.onmicrosoft.com')) return false;
  const [a, b] = await Promise.all([lookup(signingDomain), lookup(groupDomain)]);
  return a !== null && a === b;
}
