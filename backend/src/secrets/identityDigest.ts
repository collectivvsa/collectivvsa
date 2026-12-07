import { createHmac } from 'node:crypto';

export function computeIdentityDigest(initiativeKey: Buffer, value: string): string {
  return createHmac('sha256', initiativeKey).update(value).digest('hex');
}
