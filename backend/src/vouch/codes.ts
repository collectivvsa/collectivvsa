// A lead's 30-second vouch codes, 128 random bits each, kept in Redis only and never in the database.
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';

export const CODE_TTL_SECONDS = 30;
const SAVED_TTL_SECONDS = 60;
const USED_TTL_SECONDS = 120;

export interface VouchCodeRecord {
  initiativeId: string;
  epoch: number;
  leadId: string;
}

const codeKey = (code: string) => `vouch:code:${code}`;
const liveKey = (initiativeId: string, leadId: string) => `vouch:lead-live:${initiativeId}:${leadId}`;
const savedKey = (code: string) => `vouch:saved:${code}`;
const usedKey = (code: string) => `vouch:used:${code}`;

export function generateVouchCode(): string {
  return randomBytes(16).toString('base64url');
}

export async function issueVouchCode(redis: Redis, record: VouchCodeRecord): Promise<{ code: string; expiresAt: number }> {
  const previous = await redis.get(liveKey(record.initiativeId, record.leadId));
  const code = generateVouchCode();
  const multi = redis.multi();
  if (previous) multi.del(codeKey(previous));
  multi.set(codeKey(code), JSON.stringify(record), 'EX', CODE_TTL_SECONDS);
  multi.set(liveKey(record.initiativeId, record.leadId), code, 'EX', CODE_TTL_SECONDS);
  await multi.exec();
  return { code, expiresAt: Date.now() + CODE_TTL_SECONDS * 1000 };
}

// Spending a code is an atomic get-and-delete, so it signs once.
export async function spendVouchCode(redis: Redis, code: string): Promise<VouchCodeRecord | null> {
  const raw = await redis.getdel(codeKey(code));
  if (!raw) return null;
  const multi = redis.multi();
  multi.set(savedKey(code), '1', 'EX', SAVED_TTL_SECONDS);
  multi.set(usedKey(code), '1', 'EX', USED_TTL_SECONDS);
  await multi.exec();
  return JSON.parse(raw) as VouchCodeRecord;
}

export async function spentOrExpired(redis: Redis, code: string): Promise<'used' | 'expired'> {
  return (await redis.exists(usedKey(code))) === 1 ? 'used' : 'expired';
}

// Only the lead who made a code can learn whether it was used.
export async function vouchCodeStatus(
  redis: Redis,
  initiativeId: string,
  leadId: string,
  code: string,
): Promise<'live' | 'saved' | 'expired'> {
  const live = await redis.get(liveKey(initiativeId, leadId));
  if (live === code && (await redis.exists(codeKey(code))) === 1) return 'live';
  if (live === code && (await redis.exists(savedKey(code))) === 1) return 'saved';
  return 'expired';
}
