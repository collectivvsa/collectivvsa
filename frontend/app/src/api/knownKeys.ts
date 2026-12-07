import type { Fetcher } from './client';

export function getKnownKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ locked: string | null }>(`/initiatives/${initiativeId}/known-keys`);
}

export function putKnownKeys(fetcher: Fetcher, initiativeId: string, locked: string) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/known-keys`, { method: 'PUT', body: { locked } });
}

export function getMemberPublicKey(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ publicKey: string }>(`/initiatives/${initiativeId}/members/${encodeURIComponent(handle)}/public-key`);
}
