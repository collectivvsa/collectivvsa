// Operator access tokens: signed with HMAC-SHA-256 (HS256) under their own secret, apart from the
// members' and organizers' tokens, valid for 15 minutes, and naming only the operator account.
import { jwtVerify, SignJWT } from 'jose';

const ADMIN_ACCESS_TOKEN_TTL = '15m';

export interface AdminAccessTokenClaims {
  adminId: string;
}

export async function signAdminAccessToken(secret: Buffer, adminId: string): Promise<string> {
  return new SignJWT({ role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(adminId)
    .setIssuedAt()
    .setExpirationTime(ADMIN_ACCESS_TOKEN_TTL)
    .sign(secret);
}

// Accepts HS256 only, and refuses a token without a subject or the operator role claim.
export async function verifyAdminAccessToken(secret: Buffer, token: string): Promise<AdminAccessTokenClaims> {
  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });

  if (typeof payload.sub !== 'string') {
    throw new Error('Admin access token missing subject claim');
  }
  if (payload.role !== 'admin') {
    throw new Error('Admin access token missing valid role claim');
  }

  return { adminId: payload.sub };
}
