// A token-bucket rate limit kept in Redis. A bucket holds a token count and a time, nothing else, and
// expires about a minute after it would have refilled.
import type { Redis } from 'ioredis';

const TOKEN_BUCKET_SCRIPT = `
local bucket = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(bucket[1])
local ts = tonumber(bucket[2])
local capacity = tonumber(ARGV[1])
local refillRate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])

if tokens == nil then
  tokens = capacity
  ts = now
end

local elapsedSeconds = math.max(0, now - ts) / 1000
tokens = math.min(capacity, tokens + elapsedSeconds * refillRate)

local allowed = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
end

redis.call('HMSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('EXPIRE', KEYS[1], math.ceil(capacity / refillRate) + 60)

return allowed
`;

export interface TokenBucketLimits {
  capacity: number;
  refillPerSecond: number;
}

export async function consumeToken(
  redis: Redis,
  key: string,
  limits: TokenBucketLimits,
  cost = 1,
): Promise<boolean> {
  const allowed = await redis.eval(
    TOKEN_BUCKET_SCRIPT,
    1,
    key,
    limits.capacity,
    limits.refillPerSecond,
    Date.now(),
    cost,
  );
  return allowed === 1;
}

export async function peekTokens(redis: Redis, key: string, limits: TokenBucketLimits): Promise<number> {
  const [tokensRaw, tsRaw] = await redis.hmget(key, 'tokens', 'ts');
  if (tokensRaw === null || tsRaw === null) return Math.floor(limits.capacity);
  const elapsedSeconds = Math.max(0, Date.now() - Number(tsRaw)) / 1000;
  return Math.floor(Math.min(limits.capacity, Number(tokensRaw) + elapsedSeconds * limits.refillPerSecond));
}
