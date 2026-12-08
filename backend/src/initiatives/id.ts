// Generates a group's ID, which is also the invite code in its join link: eight random characters from
// lowercase letters and digits, leaving out the ones that look alike.
import { customAlphabet } from 'nanoid';

const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
const generate = customAlphabet(alphabet, 8);

export function generateInitiativeId(): string {
  return generate();
}
