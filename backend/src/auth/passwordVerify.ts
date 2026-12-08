// Checks a secret against its argon2 hash, and runs a full argon2 check even when there is no account, so
// the response time does not show whether one exists.
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';

let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  dummyHashPromise ??= argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id });
  return dummyHashPromise;
}

export async function verifyPasswordOrDummy(hash: string | null | undefined, candidate: string): Promise<boolean> {
  if (!hash) {
    await argon2.verify(await getDummyHash(), candidate);
    return false;
  }
  return argon2.verify(hash, candidate);
}
