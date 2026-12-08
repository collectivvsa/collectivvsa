// The join puzzle: a small proof of work a phone solves before a code-only join, harder while a group sees
// a burst of such joins. It holds nothing about the person.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Redis } from 'ioredis';

export const PUZZLE_TTL_MS = 5 * 60 * 1000;

export const CALM_DIFFICULTY_BITS = 15;
export const MAX_EXTRA_BITS = 4;
export const BURST_THRESHOLD = 50;
export const BURST_NOTICE_QUIET_MS = 6 * 60 * 60 * 1000;

const SLOT_MS = 5 * 60 * 1000;
const SLOTS_PER_HOUR = 12;

export interface JoinPuzzle {
  salt: string;
  difficulty: number;
  expires: number;
  mac: string;
}

export interface SolvedPuzzle extends JoinPuzzle {
  nonce: string;
}

export function puzzleSecret(jwtSigningSecret: Buffer | null): Buffer {
  const base = jwtSigningSecret ?? PROCESS_FALLBACK;
  return createHmac('sha256', base).update('join-puzzle-v1').digest();
}
const PROCESS_FALLBACK = randomBytes(32);

function macFor(secret: Buffer, initiativeId: string, p: Pick<JoinPuzzle, 'salt' | 'difficulty' | 'expires'>): string {
  return createHmac('sha256', secret).update(`${initiativeId}|${p.salt}|${p.difficulty}|${p.expires}`).digest('base64url');
}

// A puzzle is bound to one group and five minutes by an HMAC, and is spent once.
export function issuePuzzle(secret: Buffer, initiativeId: string, difficulty: number, now: number = Date.now()): JoinPuzzle {
  const salt = randomBytes(16).toString('base64url');
  const expires = now + PUZZLE_TTL_MS;
  return { salt, difficulty, expires, mac: macFor(secret, initiativeId, { salt, difficulty, expires }) };
}

export function leadingZeroBits(digest: Buffer): number {
  let bits = 0;
  for (const byte of digest) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export function puzzleDigest(salt: string, nonce: string): Buffer {
  return createHash('sha256').update(`${salt}:${nonce}`).digest();
}

export function puzzleValid(secret: Buffer, initiativeId: string, p: SolvedPuzzle, now: number = Date.now()): boolean {
  if (!Number.isInteger(p.difficulty) || p.difficulty < 1 || p.difficulty > 32) return false;
  if (!Number.isFinite(p.expires) || p.expires <= now || p.expires > now + PUZZLE_TTL_MS) return false;
  if (typeof p.nonce !== 'string' || p.nonce.length === 0 || p.nonce.length > 32) return false;
  const expected = Buffer.from(macFor(secret, initiativeId, p));
  const given = Buffer.from(p.mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return leadingZeroBits(puzzleDigest(p.salt, p.nonce)) >= p.difficulty;
}

export async function spendPuzzle(redis: Redis, p: JoinPuzzle, now: number = Date.now()): Promise<boolean> {
  const ttlMs = Math.max(1, p.expires - now);
  const set = await redis.set(`puzzle:spent:${p.salt}`, '1', 'PX', ttlMs, 'NX');
  return set === 'OK';
}

export function solvePuzzle(p: JoinPuzzle): SolvedPuzzle {
  for (let i = 0; ; i++) {
    const nonce = i.toString(36);
    if (leadingZeroBits(puzzleDigest(p.salt, nonce)) >= p.difficulty) return { ...p, nonce };
  }
}

const slotOf = (now: number) => Math.floor(now / SLOT_MS);
const slotKey = (initiativeId: string, slot: number) => `codejoin:count:${initiativeId}:${slot}`;

// Code-only joins are counted per group in five-minute slots in Redis. The difficulty reads only slots
// that have closed, so it changes only at a boundary.
export async function recordCodeJoin(redis: Redis, initiativeId: string, now: number = Date.now()): Promise<void> {
  const key = slotKey(initiativeId, slotOf(now));
  const multi = redis.multi();
  multi.incr(key);
  multi.expire(key, (SLOTS_PER_HOUR + 1) * (SLOT_MS / 1000));
  await multi.exec();
}

export async function codeJoinsLastHour(redis: Redis, initiativeId: string, now: number = Date.now()): Promise<number> {
  const current = slotOf(now);
  const keys = Array.from({ length: SLOTS_PER_HOUR }, (_, i) => slotKey(initiativeId, current - 1 - i));
  const values = await redis.mget(...keys);
  return values.reduce((sum, v) => sum + (v ? Number(v) : 0), 0);
}

export function difficultyFor(joinsLastHour: number): number {
  return CALM_DIFFICULTY_BITS + Math.min(MAX_EXTRA_BITS, Math.floor(joinsLastHour / BURST_THRESHOLD));
}

export function isBurst(joinsLastHour: number): boolean {
  return joinsLastHour >= BURST_THRESHOLD;
}

// The organizer is told of a burst once, then not again for six hours.
export async function claimBurstNotice(redis: Redis, initiativeId: string): Promise<boolean> {
  const set = await redis.set(`codejoin:burst-notified:${initiativeId}`, '1', 'PX', BURST_NOTICE_QUIET_MS, 'NX');
  return set === 'OK';
}
