// A group being created is held as a draft in Redis until its organizer proves they belong to the
// workplace. No group exists before that proof.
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

// Stores the draft under a random token for 30 minutes from its creation, never extended. It holds the
// title, the workplace domain, the sign-in method, the choices made on the create form and the policy
// edition the organizer accepted.
export async function createInitiativeDraft(redis: Redis, draft: InitiativeDraft, ttlSeconds = DRAFT_TTL_SECONDS): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await redis.set(draftKey(token), JSON.stringify(draft), 'EX', ttlSeconds);
  return token;
}

export async function peekInitiativeDraft(redis: Redis, token: string): Promise<InitiativeDraft | null> {
  const raw = await redis.get(draftKey(token));
  return raw ? (JSON.parse(raw) as InitiativeDraft) : null;
}

// Reads and deletes the draft in one step, so one draft can create at most one group.
export async function consumeInitiativeDraft(redis: Redis, token: string): Promise<InitiativeDraft | null> {
  const raw = await redis.getdel(draftKey(token));
  return raw ? (JSON.parse(raw) as InitiativeDraft) : null;
}
