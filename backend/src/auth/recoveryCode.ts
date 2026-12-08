// Recovery codes. The browser makes the code: its first group is a selector that finds the row, and the
// server keeps only an argon2id hash of a value derived from the rest. The alphabet leaves out easily
// confused characters.
import argon2 from 'argon2';
import { verifyPasswordOrDummy } from './passwordVerify.js';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_ALPHABET = ALPHABET;

export function hashRecoveryVerifier(verifier: string): Promise<string> {
  return argon2.hash(verifier, { type: argon2.argon2id });
}

// An unknown selector still costs a full argon2 check, so timing does not show which selectors exist.
export function verifyRecoveryVerifier(hash: string | null, verifier: string): Promise<boolean> {
  return verifyPasswordOrDummy(hash, verifier);
}

export const RECOVERY_CODE_EXAMPLE = 'XXXXXX-XXXXXX-XXXXXX-XXXXXX';

// A spent code can only confirm the redemption it already made, and only for 24 hours. It is forgotten
// sooner, at the first sign-in with the new credential.
export const SPENT_CODE_BACKSTOP_MS = 24 * 60 * 60 * 1000;
