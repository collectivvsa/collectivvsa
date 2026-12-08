// Makes a recovery code in the browser: 24 characters from a 30-character alphabet. The first six are a
// selector the server stores, and the other eighteen, the secret, are not sent.

export const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUPS = 4;
const GROUP_LEN = 6;

// Each character comes from a random byte below 240, so all 30 characters are equally likely.
function randomChar(): string {
  const limit = 256 - (256 % RECOVERY_ALPHABET.length);
  for (;;) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0]!;
    if (byte < limit) return RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length]!;
  }
}

export interface RecoveryCode {
  code: string;
  selector: string;
  secret: string;
}

export function newRecoveryCode(): RecoveryCode {
  const groups = Array.from({ length: GROUPS }, () => Array.from({ length: GROUP_LEN }, randomChar).join(''));
  return { code: groups.join('-'), selector: groups[0]!, secret: groups.slice(1).join('') };
}

export function parseRecoveryCode(input: string): { selector: string; secret: string } | null {
  const cleaned = input.toUpperCase().replace(new RegExp(`[^${RECOVERY_ALPHABET}]`, 'g'), '');
  if (cleaned.length !== GROUPS * GROUP_LEN) return null;
  return { selector: cleaned.slice(0, GROUP_LEN), secret: cleaned.slice(GROUP_LEN) };
}
