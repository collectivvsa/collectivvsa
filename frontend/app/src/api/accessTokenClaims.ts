// Reads the account, group and role from an access token without checking its signature, only to compare
// sessions in the browser. The server checks every token itself.
export interface TokenClaims {
  sub?: string;
  initiativeId?: string;
  role?: string;
}

export function decodeTokenClaims(token: string): TokenClaims | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    let b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    b64 += '='.repeat((4 - (b64.length % 4)) % 4);
    const claims = JSON.parse(atob(b64)) as Record<string, unknown>;
    return {
      sub: typeof claims.sub === 'string' ? claims.sub : undefined,
      initiativeId: typeof claims.initiativeId === 'string' ? claims.initiativeId : undefined,
      role: typeof claims.role === 'string' ? claims.role : undefined,
    };
  } catch {
    return null;
  }
}

// Two sets of claims match only when both name an account and the account, group and role are all the
// same.
export function claimsMatch(a: TokenClaims | null, b: TokenClaims | null): boolean {
  if (!a || !b || !a.sub || !b.sub) return false;
  return a.sub === b.sub && a.initiativeId === b.initiativeId && a.role === b.role;
}

export function sameSubject(expected: string, got: string): boolean {
  return claimsMatch(decodeTokenClaims(expected), decodeTokenClaims(got));
}
