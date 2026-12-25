// The second part of a group's invite code: six random characters the organizer can replace when a code has
// leaked. Joining needs the current one. Signing in needs only the first eight characters, the group's ID.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { customAlphabet } from 'nanoid';
import { INITIATIVE_ID_ALPHABET } from './id.js';

export const INVITE_ENDING_LENGTH = 6;
const generate = customAlphabet(INITIATIVE_ID_ALPHABET, INVITE_ENDING_LENGTH);

export function generateInviteEnding(current: string | null): string {
  let next = generate();
  while (next === current) next = generate();
  return next;
}

export const inviteEndingProperty = { type: 'string', maxLength: 32 } as const;

export const INVITE_CODE_NOT_CURRENT = 'invite_code_not_current';
export const INVITE_CODE_CHANGED = 'invite_code_changed';

// The one check: the second part sent must be the group's current one, and absent where it has none.
export function isCurrentCode(group: { inviteEnding: string | null }, given: string | null | undefined): boolean {
  return (group.inviteEnding ?? null) === (given || null);
}

// A work-account sign-in starts by opening an address, and addresses are kept in request logs, so it
// carries this ten-minute signed ticket instead of the code. Nothing about it is stored.
export const JOIN_TICKET_TTL_MS = 10 * 60 * 1000;

const PROCESS_FALLBACK = randomBytes(32);
const ticketSecret = (jwtSigningSecret: Buffer | null): Buffer =>
  createHmac('sha256', jwtSigningSecret ?? PROCESS_FALLBACK).update('invite-code-ticket-v1').digest();

const ticketMac = (jwtSigningSecret: Buffer | null, initiativeId: string, ending: string, expires: number): Buffer =>
  createHmac('sha256', ticketSecret(jwtSigningSecret)).update(`${initiativeId}|${ending}|${expires}`).digest();

export function issueJoinTicket(jwtSigningSecret: Buffer | null, initiativeId: string, ending: string, now = Date.now()): string {
  const expires = now + JOIN_TICKET_TTL_MS;
  return `${expires}.${ticketMac(jwtSigningSecret, initiativeId, ending, expires).toString('base64url')}`;
}

export function joinTicketValid(
  jwtSigningSecret: Buffer | null,
  group: { id: string; inviteEnding: string | null },
  ticket: string | undefined,
  now = Date.now(),
): boolean {
  if (group.inviteEnding === null) return true;
  const [expiresText, mac] = (ticket ?? '').split('.');
  const expires = Number(expiresText);
  if (!mac || !Number.isSafeInteger(expires) || expires < now) return false;
  const given = Buffer.from(mac, 'base64url');
  const expected = ticketMac(jwtSigningSecret, group.id, group.inviteEnding, expires);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
