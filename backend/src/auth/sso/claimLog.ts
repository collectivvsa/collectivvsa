import type { SsoProvider } from './providerEndpoints.js';

export interface SsoClaimLogFields {
  provider: SsoProvider;
  claimNames: string[];
  hd: string | null;
  hdPresent: boolean;
  tid: string | null;
  tidPresent: boolean;
  expectedDomain: string | null;
  expectedTenantId: string | null;
}

export interface LoggableClaims {
  hd?: string;
  tid?: string;
  claimNames: string[];
}

export function ssoClaimLogFields(
  provider: SsoProvider,
  claims: LoggableClaims,
  expected?: { domain?: string | null; tenantId?: string | null },
): SsoClaimLogFields {
  return {
    provider,
    claimNames: [...claims.claimNames].sort(),
    hd: claims.hd ?? null,
    hdPresent: claims.hd !== undefined,
    tid: claims.tid ?? null,
    tidPresent: claims.tid !== undefined,
    expectedDomain: expected?.domain ?? null,
    expectedTenantId: expected?.tenantId ?? null,
  };
}
