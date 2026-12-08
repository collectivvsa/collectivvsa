// Turns a client IP address, email address or username into a keyed hash (HMAC-SHA-256 with a server
// secret) before it is used in a rate-limit key, so none of them is written to Redis as is.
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

// The email hash uses one server key for every group, so an address shares one limit across groups. It is
// separate from the identity fingerprint, which differs by group.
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
