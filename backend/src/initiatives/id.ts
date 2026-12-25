// Generates a group's ID, which is also the invite code in its join link, or the first part of it once the
// organizer has changed the code: eight random characters from lowercase letters and digits, leaving out the
// ones that look alike.
import { customAlphabet } from 'nanoid';

export const INITIATIVE_ID_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const INITIATIVE_ID_LENGTH = 8;
const generate = customAlphabet(INITIATIVE_ID_ALPHABET, INITIATIVE_ID_LENGTH);

export function generateInitiativeId(): string {
  return generate();
}
