// The live website also answers at the hosting provider's own address, where the server refuses its calls.
// A visitor who opens it there is sent to the same page at collectivvsa.com, or at the console's own address.
import { API_BASE_URL } from '../api/client';

const LIVE_SERVER = 'https://api.collectivvsa.com';

export const OWN_ADDRESS = {
  site: 'https://collectivvsa.com',
  console: 'https://admin.collectivvsa.com',
} as const;

const HOSTING_NAME = /\.(?:web\.app|firebaseapp\.com)$/;

export function samePageAtOwnAddress(
  part: keyof typeof OWN_ADDRESS,
  here: Pick<Location, 'hostname' | 'pathname' | 'search' | 'hash'>,
  server: string = API_BASE_URL,
): string | null {
  if (server !== LIVE_SERVER || !HOSTING_NAME.test(here.hostname)) return null;
  return OWN_ADDRESS[part] + here.pathname + here.search + here.hash;
}

export function leaveForOwnAddress(part: keyof typeof OWN_ADDRESS): boolean {
  const to = samePageAtOwnAddress(part, window.location);
  if (to === null) return false;
  window.location.replace(to);
  return true;
}
