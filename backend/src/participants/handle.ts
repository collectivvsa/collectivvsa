// A member's handle: a random 8-character identifier within one group, which the app uses to point at a
// member instead of their display name. It is not a secret, and no permission depends on it.
import { customAlphabet } from 'nanoid';

const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
const generate = customAlphabet(alphabet, 8);

export function generateParticipantHandle(): string {
  return generate();
}
