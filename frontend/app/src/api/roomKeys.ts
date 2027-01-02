// The organizers' room key's calls, for the organizers only. Every key is sent sealed so the server cannot
// open it.
import type { Fetcher } from './client';
import { noteRequests } from './groupKeys';
import { noteSecondHalves, type SecondHalfPublic } from '../crypto/secondHalf';
import type { SealedName } from './types';

export interface RoomKeyState {
  epochs: number[];
  grants: Array<{ epoch: number; sealedKey: string }>;
  handOvers: Array<{ epoch: number; sealedKey: string }>;
  liveEpochs: number[];
  waitingLeads?: Array<{ handle: string; username: string | null; name?: SealedName | null }>;
  canStart: boolean;
  renewDue?: boolean;
  canRestart?: boolean;
  request?: { proofEpoch: number; createdAt: string } | null;
  advanceRequest?: { proofEpoch: number } | null;
}

export function getRoomKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<RoomKeyState>(`/initiatives/${initiativeId}/room-keys`);
}

export function createFirstRoomKey(fetcher: Fetcher, initiativeId: string, sealedKey: string) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/room-keys`, { body: { sealedKey } });
}

export function getRoomKeyPublicKey(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ publicKey: string; second?: SecondHalfPublic }>(`/initiatives/${initiativeId}/room-keys/public-key/${encodeURIComponent(handle)}`).then((named) => {
    noteSecondHalves([named]);
    return named;
  });
}

// Copies left for another lead or an invitee, one per epoch, each sealed to their public key.
export function leaveRoomKeyCopies(fetcher: Fetcher, initiativeId: string, handle: string, copies: Array<{ epoch: number; sealedKey: string }>) {
  return fetcher<{ left: number }>(`/initiatives/${initiativeId}/room-keys/hand-overs`, { body: { handle, copies } });
}

export function storeOwnRoomKeyCopies(fetcher: Fetcher, initiativeId: string, copies: Array<{ epoch: number; sealedKey: string }>) {
  return fetcher<{ stored: number }>(`/initiatives/${initiativeId}/room-keys/mine`, { method: 'PUT', body: { copies } });
}

export function createNextRoomKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: { epoch: number; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> },
) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/room-keys/epochs`, { body });
}

export function askForNextRoomKeyInAdvance(fetcher: Fetcher, initiativeId: string, body: { proofEpoch: number; proof: string }) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/room-keys/advance-request`, { method: 'PUT', body });
}

export function getRoomKeyAdvanceRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string; second?: SecondHalfPublic }> }>(`/initiatives/${initiativeId}/room-keys/advance-requests`).then(noteRequests);
}

export function restartRoomKeyRequest(fetcher: Fetcher, initiativeId: string, body: { epoch: number; sealedKey: string }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/room-keys/restart`, { body });
}

export function askForRoomKeys(fetcher: Fetcher, initiativeId: string, body: { proofEpoch: number; proof: string }) {
  return fetcher<{ status: 'waiting' }>(`/initiatives/${initiativeId}/room-keys/request`, { body });
}

export function getRoomKeyRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: Array<{ handle: string; publicKey: string; proofEpoch: number; proof: string; second?: SecondHalfPublic }> }>(`/initiatives/${initiativeId}/room-keys/requests`).then(noteRequests);
}
