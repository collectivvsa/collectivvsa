// The send-a-code challenge: four words a person sends in a message from their work address. Kept in Redis
// for 30 minutes with the words, when they were made, what they are for and, for a join, the second part
// of a changed invite code, never an address. At most five tries.
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { WORD_COUNT, generateWord, generateWords, type SentCodeLanguage, type WordCategory } from './words.js';

export const SENT_CHALLENGE_TTL_SECONDS = 30 * 60;
export const SENT_MAX_ATTEMPTS = 5;
export const SENT_MAX_WORD_CHANGES = 30;

export type SentChallengeContext =
  | { purpose: 'participant_join'; initiativeId: string; inviteEnding?: string | null }
  | { purpose: 'membership_verify'; initiativeId: string }
  | { purpose: 'organizer_create'; draftToken: string };

const key = (challengeId: string) => `sent-challenge:${challengeId}`;

const CLAIM_ATTEMPT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return {-1}
end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
return {attempts, redis.call('HGET', KEYS[1], 'words'), redis.call('HGET', KEYS[1], 'context'), redis.call('HGET', KEYS[1], 'issued'), redis.call('HGET', KEYS[1], 'draws')}
`;

const CHANGE_WORDS_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return -1
end
if redis.call('HGET', KEYS[1], 'words') ~= ARGV[1] then
  return -2
end
local changes = redis.call('HINCRBY', KEYS[1], 'changes', 1)
if changes > tonumber(ARGV[6]) then
  return -3
end
redis.call('HSET', KEYS[1], 'words', ARGV[2], 'draws', ARGV[3], 'issued', ARGV[4])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
return changes
`;

// The words are drawn with a cryptographic random number generator, and kept as shown, since they are not
// secret.
export async function createSentChallenge(
  redis: Redis,
  params: { lang: SentCodeLanguage; category?: WordCategory; context: SentChallengeContext; nowSeconds?: number },
): Promise<{ challengeId: string; words: string[] }> {
  const challengeId = randomBytes(16).toString('base64url');
  const words = generateWords(params.lang, params.category ?? 'mixed');
  const issued = String(params.nowSeconds ?? Math.floor(Date.now() / 1000));
  await redis
    .multi()
    .hset(key(challengeId), {
      words: JSON.stringify(words),
      draws: JSON.stringify(words.map(() => 1)),
      context: JSON.stringify(params.context),
      attempts: '0',
      issued,
    })
    .expire(key(challengeId), SENT_CHALLENGE_TTL_SECONDS)
    .exec();
  return { challengeId, words };
}

export type ClaimResult =
  | { outcome: 'not_found' }
  | { outcome: 'too_many_attempts' }
  | {
      outcome: 'claimed';
      words: string[];
      context: SentChallengeContext;
      lastAttempt: boolean;
      issuedAt: number | null;
      draws: number[];
    };

// Each try is counted before the message is checked, so parallel tries cannot pass five.
export async function claimSentAttempt(redis: Redis, challengeId: string): Promise<ClaimResult> {
  const claimed = (await redis.eval(CLAIM_ATTEMPT_SCRIPT, 1, key(challengeId))) as [number, string?, string?, string?, string?];
  const attempts = Number(claimed[0]);
  if (attempts === -1) return { outcome: 'not_found' };
  if (attempts > SENT_MAX_ATTEMPTS) {
    await redis.del(key(challengeId));
    return { outcome: 'too_many_attempts' };
  }
  return {
    outcome: 'claimed',
    words: JSON.parse(claimed[1] ?? '[]') as string[],
    context: JSON.parse(claimed[2] ?? '{}') as SentChallengeContext,
    lastAttempt: attempts >= SENT_MAX_ATTEMPTS,
    issuedAt: claimed[3] && /^\d+$/.test(claimed[3]) ? Number(claimed[3]) : null,
    draws: parseDraws(claimed[4]),
  };
}

function parseDraws(raw: string | undefined): number[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(value) && value.length === WORD_COUNT && value.every((n) => Number.isInteger(n) && n >= 1)) {
      return value as number[];
    }
  } catch {
  }
  return Array.from({ length: WORD_COUNT }, () => 1);
}

export type ChangeResult =
  | { outcome: 'not_found' }
  | { outcome: 'too_many_changes' }
  | { outcome: 'changed'; words: string[]; context: SentChallengeContext };

// New words replace the old ones at once, up to 30 changes, each with a fresh 30 minutes and a new time
// the message must be signed after, allowing ten minutes of clock difference.
export async function changeSentWords(
  redis: Redis,
  params: { challengeId: string; lang: SentCodeLanguage; category: WordCategory; index: number | null; nowSeconds?: number },
): Promise<ChangeResult> {
  for (let round = 0; round < 3; round += 1) {
    const [rawWords = null, rawDraws = null, rawContext = null] = await redis.hmget(key(params.challengeId), 'words', 'draws', 'context');
    if (rawWords === null || rawContext === null) return { outcome: 'not_found' };
    const words = JSON.parse(rawWords) as string[];
    const draws = parseDraws(rawDraws ?? undefined);
    const next =
      params.index === null
        ? generateWords(params.lang, params.category)
        : words.map((w, i) => (i === params.index ? generateWord(params.lang, params.category, words) : w));
    const nextDraws = draws.map((d, i) => (params.index === null || i === params.index ? d + 1 : d));
    const issued = String(params.nowSeconds ?? Math.floor(Date.now() / 1000));
    const result = Number(
      await redis.eval(
        CHANGE_WORDS_SCRIPT,
        1,
        key(params.challengeId),
        rawWords,
        JSON.stringify(next),
        JSON.stringify(nextDraws),
        issued,
        String(SENT_CHALLENGE_TTL_SECONDS),
        String(SENT_MAX_WORD_CHANGES),
      ),
    );
    if (result === -1) return { outcome: 'not_found' };
    if (result === -3) return { outcome: 'too_many_changes' };
    if (result > 0) return { outcome: 'changed', words: next, context: JSON.parse(rawContext) as SentChallengeContext };
  }
  return { outcome: 'not_found' };
}

export async function deleteSentChallenge(redis: Redis, challengeId: string): Promise<void> {
  await redis.del(key(challengeId));
}
