import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { VerificationMethod } from './repository.js';

const DRAFT_TTL_SECONDS = 30 * 60;

export interface InitiativeDraft {
  title: string;
  domain: string;
  verificationMethod: VerificationMethod;
  hasExistingUnion?: boolean;
  codeIsEnough?: boolean;
  policyVersion?: string;
  policyTextSha256?: string;
  policyTextLanguage?: string;
}

function draftKey(token: string): string {
  return `initiative-draft:${token}`;
}

export async function createInitiativeDraft(redis: Redis, draft: InitiativeDraft, ttlSeconds = DRAFT_TTL_SECONDS): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await redis.set(draftKey(token), JSON.stringify(draft), 'EX', ttlSeconds);
  return token;
}

export async function peekInitiativeDraft(redis: Redis, token: string): Promise<InitiativeDraft | null> {
  const raw = await redis.get(draftKey(token));
  return raw ? (JSON.parse(raw) as InitiativeDraft) : null;
}

export async function consumeInitiativeDraft(redis: Redis, token: string): Promise<InitiativeDraft | null> {
  const raw = await redis.getdel(draftKey(token));
  return raw ? (JSON.parse(raw) as InitiativeDraft) : null;
}
