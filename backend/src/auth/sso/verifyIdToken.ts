// Checks a provider's ID token: its signature against the provider's published keys (RS256 or ES256 only),
// its audience, and its issuer (fixed for Google, tied to the tenant for Microsoft). Only the account ID,
// nonce, Google domain, Microsoft tenant and claim names are returned.
import { createRemoteJWKSet, jwtVerify } from 'jose';

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(jwksUri: string): ReturnType<typeof createRemoteJWKSet> {
  let jwks = jwksCache.get(jwksUri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: 10_000 });
    jwksCache.set(jwksUri, jwks);
  }
  return jwks;
}

export interface IdTokenClaims {
  sub: string;
  nonce?: string;
  hd?: string;
  tid?: string;
  claimNames: string[];
}

export async function verifySsoIdToken(params: {
  idToken: string;
  jwksUri: string;
  audience: string;
  issuer?: string;
}): Promise<IdTokenClaims> {
  const jwks = getJwks(params.jwksUri);
  const { payload } = await jwtVerify(params.idToken, jwks, {
    algorithms: ['RS256', 'ES256'],
    audience: params.audience,
    ...(params.issuer ? { issuer: params.issuer } : {}),
  });

  if (typeof payload.sub !== 'string') {
    throw new Error('ID token missing sub claim');
  }

  const tid = typeof payload.tid === 'string' ? payload.tid : undefined;
  if (!params.issuer && tid && typeof payload.iss === 'string' && !payload.iss.includes(tid)) {
    throw new Error('ID token issuer does not match its tenant');
  }

  // A fixed list of fields is returned, so the email and the values of every other claim stop here.
  return {
    sub: payload.sub,
    nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
    hd: typeof payload.hd === 'string' ? payload.hd : undefined,
    tid,
    claimNames: Object.keys(payload).sort(),
  };
}
