// Seals a new organizer's normalized work address with AES-256-GCM, so it can wait in the email challenge
// until the code is confirmed. It cannot be fingerprinted earlier, because the group the fingerprint
// belongs to does not exist yet. The key is derived (HKDF-SHA-256) from the server's token-signing secret.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function sealKey(serverSecret: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', serverSecret, Buffer.alloc(0), Buffer.from('challenge-identity', 'utf8'), 32));
}

// Each seal uses a fresh random 12-byte IV, and the authentication tag makes any change to it detectable.
export function sealChallengeIdentity(serverSecret: Buffer, value: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', sealKey(serverSecret), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

// Opening returns nothing for a malformed or altered value, and the confirm step then refuses to create
// the group.
export function openChallengeIdentity(serverSecret: Buffer, sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    if (raw.length <= IV_LENGTH + AUTH_TAG_LENGTH) return null;
    const decipher = createDecipheriv('aes-256-gcm', sealKey(serverSecret), raw.subarray(0, IV_LENGTH));
    decipher.setAuthTag(raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH));
    return Buffer.concat([decipher.update(raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
