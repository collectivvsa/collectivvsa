// Stores and fetches this member's memory of which key each handle writes with, sealed to their own key so
// the server cannot open it. Also fetches a member's public key for comparing words.
import type { Fetcher } from './client';
import { noteSecondHalves, type SecondHalfPublic } from '../crypto/secondHalf';

export function getKnownKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ locked: string | null }>(`/initiatives/${initiativeId}/known-keys`);
}

export function putKnownKeys(fetcher: Fetcher, initiativeId: string, locked: string) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/known-keys`, { method: 'PUT', body: { locked } });
}

export function getMemberPublicKey(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ publicKey: string; second?: SecondHalfPublic }>(`/initiatives/${initiativeId}/members/${encodeURIComponent(handle)}/public-key`).then((named) => {
    noteSecondHalves([named]);
    return named;
  });
}
