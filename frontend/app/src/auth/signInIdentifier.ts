// Splits a combined "code/username" sign-in value, which a password manager can store and fill, into the
// group's invite code and the username. Nothing is stored.

const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const CODE_LENGTH = 8;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const INVITE_CODE_ALPHABET = CODE_ALPHABET;
export const INVITE_CODE_LENGTH = CODE_LENGTH;

export const SIGN_IN_SEPARATOR = '/';

export function isInviteCode(value: string): boolean {
  return CODE.test(value);
}

export function signInIdentifier(initiativeId: string, username: string): string {
  return `${initiativeId}${SIGN_IN_SEPARATOR}${username}`;
}

export function splitSignInIdentifier(raw: string): { code: string; username: string } | null {
  const at = raw.indexOf(SIGN_IN_SEPARATOR);
  if (at <= 0) return null;
  const code = raw.slice(0, at).trim().toLowerCase();
  const username = raw.slice(at + SIGN_IN_SEPARATOR.length).trim();
  if (!isInviteCode(code) || !username) return null;
  return { code, username };
}
