// Computes a member's identity fingerprint: a keyed one-way hash (HMAC-SHA-256) of their normalized
// email address, or of the account ID their sign-in provider gives. It shows whether someone has already
// joined a group without keeping the address. The key is the group's own, so fingerprints differ by group.
import { createHmac } from 'node:crypto';

export function computeIdentityDigest(initiativeKey: Buffer, value: string): string {
  return createHmac('sha256', initiativeKey).update(value).digest('hex');
}
