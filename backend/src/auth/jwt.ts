// Access tokens: signed with HMAC-SHA-256 (HS256) and valid for 15 minutes. Each names the account, the
// group, the role and the credential's generation, which is checked against the database on every
// signed-in request.
import { jwtVerify, SignJWT } from 'jose';

const ACCESS_TOKEN_TTL = '15m';

export type SubjectRole = 'organizer' | 'participant';

export interface AccessTokenClaims {
  subjectId: string;
  initiativeId: string;
  role: SubjectRole;
  gen: number;
}

export interface VerifiedAccessToken extends AccessTokenClaims {
  exp: number;
}

export async function signAccessToken(secret: Buffer, claims: AccessTokenClaims): Promise<string> {
  return new SignJWT({ initiativeId: claims.initiativeId, role: claims.role, gen: claims.gen })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.subjectId)
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(secret);
}

// Accepts HS256 only, and refuses a token missing any of these claims or its expiry.
export async function verifyAccessToken(secret: Buffer, token: string): Promise<VerifiedAccessToken> {
  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });

  if (typeof payload.sub !== 'string') {
    throw new Error('Access token missing subject claim');
  }
  if (typeof payload.initiativeId !== 'string') {
    throw new Error('Access token missing initiativeId claim');
  }
  if (payload.role !== 'organizer' && payload.role !== 'participant') {
    throw new Error('Access token missing valid role claim');
  }
  if (typeof payload.gen !== 'number') {
    throw new Error('Access token missing generation claim');
  }
  if (typeof payload.exp !== 'number') {
    throw new Error('Access token missing expiry claim');
  }

  return {
    subjectId: payload.sub,
    initiativeId: payload.initiativeId,
    role: payload.role,
    gen: payload.gen,
    exp: payload.exp,
  };
}
