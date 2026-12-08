// The group key's calls. Every key sent is sealed or locked in a member's browser so the server cannot
// open it, and an ask for the key carries a proof made from the invite words.
import type { Fetcher } from './client';

export interface GroupKeyAnswer {
  decision: 'grant' | 'refuse';
  handOvers: Array<{ epoch: number; sealedKey: string }>;
}

export interface GroupKeyState {
  epochs: Array<{ epoch: number; inviteSecretLocked: string }>;
  grants: Array<{ epoch: number; sealedKey: string }>;
  request: {
    status: 'waiting' | 'granted'; createdAt: string; wordsLocked: string; answers: GroupKeyAnswer[];
    visibleInMs?: number | null;
  } | null;
  renewDue: boolean;
  liveEpochs: number[];
  canRestart?: boolean;
  advanceRequest?: boolean;
  renewalCopies?: Array<{ epoch: number; sealedKey: string }>;
}

export function restartGroupKey(fetcher: Fetcher, initiativeId: string, body: { epoch: number; inviteSecretLocked: string; sealedKey: string }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/group-keys/restart`, { body });
}

// A renewal: the same invite words locked under the new key, its maker's own copy, and copies for members
// who asked in advance.
export function createNextGroupKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: { epoch: number; inviteSecretLocked: string; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> },
) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/group-keys/epochs`, { body });
}

export function askForNextGroupKeyInAdvance(fetcher: Fetcher, initiativeId: string, body: { proof: string }) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/group-keys/advance-request`, { method: 'PUT', body });
}

export function getGroupKeyAdvanceRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: Array<{ handle: string; publicKey: string; proof: string }> }>(`/initiatives/${initiativeId}/group-keys/advance-requests`);
}

export function getGroupKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<GroupKeyState>(`/initiatives/${initiativeId}/group-keys`);
}

export function createFirstGroupKey(fetcher: Fetcher, initiativeId: string, body: { inviteSecretLocked: string; sealedKey: string }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/group-keys`, { body });
}

// A newcomer's ask: the proof, and the words locked to their own key. The words themselves are not sent.
export function askForGroupKey(fetcher: Fetcher, initiativeId: string, body: { proof: string; wordsLocked: string }) {
  return fetcher<{ status: 'waiting' }>(`/initiatives/${initiativeId}/group-keys/request`, { body });
}

export function storeOwnGroupKeyCopies(fetcher: Fetcher, initiativeId: string, copies: Array<{ epoch: number; sealedKey: string }>) {
  return fetcher<{ stored: number }>(`/initiatives/${initiativeId}/group-keys/mine`, { method: 'PUT', body: { copies } });
}

export function getGroupKeyRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: Array<{ id: string; publicKey: string; proof: string; lacks?: number[] }>; nextMarkInMs?: number | null }>(`/initiatives/${initiativeId}/group-keys/requests`);
}

// A member's app answers an ask by handing over the keys sealed to the asker's public key, or refuses it.
export function answerGroupKeyRequest(
  fetcher: Fetcher,
  initiativeId: string,
  requestId: string,
  body: { decision: 'grant'; grants: Array<{ epoch: number; sealedKey: string }> } | { decision: 'refuse' },
) {
  return fetcher<{ status: 'granted' | 'refused' }>(`/initiatives/${initiativeId}/group-keys/requests/${requestId}`, { body });
}
