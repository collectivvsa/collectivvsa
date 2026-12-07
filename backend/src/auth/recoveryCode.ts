import argon2 from 'argon2';
import { verifyPasswordOrDummy } from './passwordVerify.js';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_ALPHABET = ALPHABET;

export function hashRecoveryVerifier(verifier: string): Promise<string> {
  return argon2.hash(verifier, { type: argon2.argon2id });
}

export function verifyRecoveryVerifier(hash: string | null, verifier: string): Promise<boolean> {
  return verifyPasswordOrDummy(hash, verifier);
}

export const RECOVERY_CODE_EXAMPLE = 'XXXXXX-XXXXXX-XXXXXX-XXXXXX';

export const SPENT_CODE_BACKSTOP_MS = 24 * 60 * 60 * 1000;
