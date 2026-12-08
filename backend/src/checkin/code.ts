// A check-in code: five digits drawn with a cryptographic random number generator.
import { randomInt } from 'node:crypto';

export function generateCheckinCode(): string {
  return String(randomInt(0, 100_000)).padStart(5, '0');
}
