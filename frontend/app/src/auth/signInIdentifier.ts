// Reads a typed or linked invite code: the group's eight characters, and the second part after them once the
// organizer has changed the code. Also splits a combined "code/username" sign-in value, which a password manager
// can store and fill. Nothing is stored.

const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const CODE_LENGTH = 8;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const INVITE_CODE_ALPHABET = CODE_ALPHABET;
export const INVITE_CODE_LENGTH = CODE_LENGTH;

// Joining needs the second part once a group has one. Signing in needs only the first eight characters.
const ENDING_LENGTH = 6;
const WHOLE_CODE = new RegExp(`^([${CODE_ALPHABET}]{${CODE_LENGTH}})(?:[\\s\\u2010-\\u2015-]*([${CODE_ALPHABET}]{${ENDING_LENGTH}}))?$`);
const ENDING = new RegExp(`^[${CODE_ALPHABET}]{${ENDING_LENGTH}}$`);

export const INVITE_ENDING_LENGTH = ENDING_LENGTH;

export interface InviteCode {
  id: string;
  ending: string | null;
}

export function parseInviteCode(raw: string): InviteCode | null {
  const match = WHOLE_CODE.exec(raw.trim().toLowerCase());
  return match ? { id: match[1]!, ending: match[2] ?? null } : null;
}

export function formatInviteCode(id: string, ending: string | null): string {
  return ending === null ? id : `${id}-${ending}`;
}

export function endingFrom(value: unknown): string | null {
  return typeof value === 'string' && ENDING.test(value) ? value : null;
}

export function signInCode(raw: string): string {
  return parseInviteCode(raw)?.id ?? raw.trim().toLowerCase();
}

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
  const code = parseInviteCode(raw.slice(0, at))?.id;
  const username = raw.slice(at + SIGN_IN_SEPARATOR.length).trim();
  if (!code || !username) return null;
  return { code, username };
}
