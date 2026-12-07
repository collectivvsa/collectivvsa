import { createHmac } from 'node:crypto';

let ipHashKey: Buffer | null = null;

export function configureIpHashKey(key: Buffer): void {
  ipHashKey = key;
}

export function hashClientIp(ip: string): string {
  if (!ipHashKey) {
    throw new Error('hashClientIp: ip hash key not configured — call configureIpHashKey() at startup');
  }
  return createHmac('sha256', ipHashKey).update(`client-ip:${ip}`).digest('base64url').slice(0, 22);
}

export function hashRateLimitEmail(normalizedEmail: string): string {
  if (!ipHashKey) {
    throw new Error('hashRateLimitEmail: hash key not configured — call configureIpHashKey() at startup');
  }
  return createHmac('sha256', ipHashKey).update(`rl-email:${normalizedEmail}`).digest('base64url').slice(0, 22);
}

export function hashRateLimitUsername(username: string): string {
  if (!ipHashKey) {
    throw new Error('hashRateLimitUsername: hash key not configured — call configureIpHashKey() at startup');
  }
  return createHmac('sha256', ipHashKey).update(`rl-username:${username.toLowerCase()}`).digest('base64url').slice(0, 22);
}
