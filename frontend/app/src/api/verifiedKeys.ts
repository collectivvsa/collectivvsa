// The Verified chat key's calls, for the organizing team and the members it verified in person. Every key
// is sent sealed so the server cannot open it.
import type { Fetcher } from './client';
import { noteRequests } from './groupKeys';
import type { SecondHalfPublic } from '../crypto/secondHalf';

type Copy = { epoch: number; sealedKey: string };

export interface VerifiedKeyState {
  epochs: number[];
  grants: Copy[];
  handOvers: Copy[];
  liveEpochs: number[];
  lead: boolean;
  canStart: boolean;
  canRestart: boolean;
  renewDue: boolean;
  request: { proofEpoch: number; createdAt: string } | null;
  leadRequest: { roomEpoch: number; createdAt: string } | null;
  advanceRequest?: { roomEpoch: number } | { proofEpoch: number } | null;
}

export function getVerifiedKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<VerifiedKeyState>(`/initiatives/${initiativeId}/verified-keys`);
}

export function createFirstVerifiedKey(fetcher: Fetcher, initiativeId: string, sealedKey: string) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/verified-keys`, { body: { sealedKey } });
}

export function createNextVerifiedKey(fetcher: Fetcher, initiativeId: string, body: Copy & { copies?: Array<{ handle: string; sealedKey: string }> }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/verified-keys/epochs`, { body });
}

export function askForNextVerifiedKeyInAdvance(fetcher: Fetcher, initiativeId: string, body: { roomEpoch: number; proof: string } | { proofEpoch: number; proof: string }) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/verified-keys/advance-request`, { method: 'PUT', body });
}

export function getVerifiedKeyAdvanceRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{
    leadRequests: Array<{ handle: string; publicKey: string; roomEpoch: number; proof: string; second?: SecondHalfPublic }>;
    requests: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string; second?: SecondHalfPublic }>;
  }>(`/initiatives/${initiativeId}/verified-keys/advance-requests`).then(noteRequests);
}

export function restartVerifiedKeyRequest(fetcher: Fetcher, initiativeId: string, body: Copy) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/verified-keys/restart`, { body });
}

export function askForVerifiedKeyAsLead(fetcher: Fetcher, initiativeId: string, body: { roomEpoch: number; proof: string }) {
  return fetcher<{ status: 'waiting' }>(`/initiatives/${initiativeId}/verified-keys/lead-request`, { body });
}

export function leaveVerifiedKeyCopies(fetcher: Fetcher, initiativeId: string, handle: string, copies: Copy[]) {
  return fetcher<{ left: number }>(`/initiatives/${initiativeId}/verified-keys/hand-overs`, { body: { handle, copies } });
}

export function storeOwnVerifiedKeyCopies(fetcher: Fetcher, initiativeId: string, copies: Copy[]) {
  return fetcher<{ stored: number }>(`/initiatives/${initiativeId}/verified-keys/mine`, { method: 'PUT', body: { copies } });
}

export function askForVerifiedKeys(fetcher: Fetcher, initiativeId: string, body: { proofEpoch: number; proof: string }) {
  return fetcher<{ status: 'waiting' }>(`/initiatives/${initiativeId}/verified-keys/request`, { body });
}

export function getVerifiedKeyRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{
    requests: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string; second?: SecondHalfPublic }>;
    leadRequests: Array<{ handle: string; publicKey: string; roomEpoch: number; proof: string; second?: SecondHalfPublic }>;
  }>(`/initiatives/${initiativeId}/verified-keys/requests`).then(noteRequests);
}
