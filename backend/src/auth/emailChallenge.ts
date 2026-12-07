import { randomBytes, randomInt } from 'node:crypto';
import argon2 from 'argon2';
import type { Redis } from 'ioredis';

const CHALLENGE_TTL_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 5;

function challengeKey(challengeId: string): string {
  return `email-challenge:${challengeId}`;
}

const CLAIM_ATTEMPT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return {-1}
end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
local codeHash = redis.call('HGET', KEYS[1], 'codeHash')
local context = redis.call('HGET', KEYS[1], 'context')
return {attempts, codeHash, context}
`;

export function generateVerificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export type ChallengeContext =
  | { purpose: 'participant_join'; initiativeId: string; digest: string }
  | { purpose: 'organizer_return'; returnId: string; initiativeId: string; digest: string }
  | { purpose: 'membership_verify'; initiativeId: string; digest: string }
  | {
      purpose: 'organizer_create';
      draftToken: string;
      sealedIdentity?: string;
    };

export async function createEmailChallenge(
  redis: Redis,
  params: { code: string; context: ChallengeContext },
): Promise<string> {
  const challengeId = randomBytes(16).toString('base64url');
  const codeHash = await argon2.hash(params.code, { type: argon2.argon2id });
  const key = challengeKey(challengeId);

  await redis
    .multi()
    .hset(key, { context: JSON.stringify(params.context), codeHash, attempts: '0' })
    .expire(key, CHALLENGE_TTL_SECONDS)
    .exec();

  return challengeId;
}

export type ConfirmResult =
  | { outcome: 'not_found' }
  | { outcome: 'too_many_attempts' }
  | { outcome: 'incorrect_code' }
  | { outcome: 'verified'; context: ChallengeContext };

export async function confirmEmailChallenge(redis: Redis, challengeId: string, code: string): Promise<ConfirmResult> {
  const key = challengeKey(challengeId);

  const claimed = (await redis.eval(CLAIM_ATTEMPT_SCRIPT, 1, key)) as [number, string?, string?];
  const attempts = Number(claimed[0]);
  if (attempts === -1) {
    return { outcome: 'not_found' };
  }
  if (attempts > MAX_ATTEMPTS) {
    await redis.del(key);
    return { outcome: 'too_many_attempts' };
  }

  const codeHash = claimed[1] ?? '';
  const rawContext = claimed[2] ?? '{}';
  const isMatch = await argon2.verify(codeHash, code);
  if (!isMatch) {
    if (attempts >= MAX_ATTEMPTS) {
      await redis.del(key);
      return { outcome: 'too_many_attempts' };
    }
    return { outcome: 'incorrect_code' };
  }

  await redis.del(key);
  return { outcome: 'verified', context: JSON.parse(rawContext) as ChallengeContext };
}
