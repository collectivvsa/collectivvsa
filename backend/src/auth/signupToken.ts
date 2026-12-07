import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';

const SIGNUP_TOKEN_TTL_SECONDS = 15 * 60;

function signupTokenKey(token: string): string {
  return `signup-token:${token}`;
}

export interface SignupTokenPayload {
  initiativeId: string;
  digest: string;
  method: 'sso_google' | 'sso_microsoft' | 'email_code' | 'code';
  expiresAt?: number;
  conflicts?: number;
}

export async function issueSignupToken(redis: Redis, payload: SignupTokenPayload): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = payload.expiresAt ?? now + SIGNUP_TOKEN_TTL_SECONDS * 1000;
  const ttlSeconds = Math.max(1, Math.ceil((expiresAt - now) / 1000));
  const stored: SignupTokenPayload = { ...payload, expiresAt };
  await redis.set(signupTokenKey(token), JSON.stringify(stored), 'EX', ttlSeconds);
  return token;
}

export async function consumeSignupToken(redis: Redis, token: string): Promise<SignupTokenPayload | null> {
  const raw = await redis.getdel(signupTokenKey(token));
  if (!raw) {
    return null;
  }
  return JSON.parse(raw) as SignupTokenPayload;
}
