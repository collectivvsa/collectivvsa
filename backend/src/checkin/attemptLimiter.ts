// Limits each member to ten check-in code attempts in fifteen minutes from the first, counted in Redis
// before each code is compared.
import type { Redis } from 'ioredis';

export const CHECKIN_MAX_ATTEMPTS = 10;
const LOCKOUT_TTL_SECONDS = 15 * 60;

function attemptsKey(participantId: string): string {
  return `checkin-attempts:${participantId}`;
}

const CLAIM_ATTEMPT_SCRIPT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return n
`;

export async function claimCheckinAttempt(redis: Redis, participantId: string): Promise<number> {
  const n = await redis.eval(CLAIM_ATTEMPT_SCRIPT, 1, attemptsKey(participantId), String(LOCKOUT_TTL_SECONDS));
  return Number(n);
}

export async function clearCheckinAttempts(redis: Redis, participantId: string): Promise<void> {
  await redis.del(attemptsKey(participantId));
}
