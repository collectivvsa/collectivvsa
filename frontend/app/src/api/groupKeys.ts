// The group key's calls. Every key sent is sealed or locked in a member's browser so the server cannot
// open it, and an ask for the key carries a proof made from the invite words.
import type { Fetcher } from './client';
import { noteSecondHalves, type SecondHalfPublic } from '../crypto/secondHalf';

export function noteRequests<T extends { requests?: Array<{ publicKey: string; second?: SecondHalfPublic }> | null; leadRequests?: Array<{ publicKey: string; second?: SecondHalfPublic }> | null }>(answer: T): T {
  noteSecondHalves([...(answer?.requests ?? []), ...(answer?.leadRequests ?? [])]);
  return answer;
}

export interface GroupKeyAnswer {
  decision: 'grant' | 'refuse';
  handOvers: Array<{ epoch: number; sealedKey: string }>;
}

export interface GroupKeyState {
  secondHalf?: true;
  epochs: Array<{ epoch: number; inviteSecretLocked: string }>;
  grants: Array<{ epoch: number; sealedKey: string }>;
  request: {
    status: 'waiting' | 'granted'; createdAt: string; wordsLocked: string; answers: GroupKeyAnswer[];
    visibleInMs?: number | null;
  } | null;
  renewDue: boolean;
  liveEpochs: number[];
  newestEpoch?: number | null;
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
  return fetcher<{ requests: Array<{ handle: string; publicKey: string; proof: string; second?: SecondHalfPublic }> }>(`/initiatives/${initiativeId}/group-keys/advance-requests`).then(noteRequests);
}

export function getGroupKeys(fetcher: Fetcher, initiativeId: string, since?: number | null) {
  return fetcher<GroupKeyState>(`/initiatives/${initiativeId}/group-keys${typeof since === 'number' ? `?since=${since}` : ''}`);
}

export function createFirstGroupKey(fetcher: Fetcher, initiativeId: string, body: { inviteSecretLocked: string; sealedKey: string }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/group-keys`, { body });
}

// A newcomer's ask: the proof, and the words locked to their own key. The words themselves are not sent.
export function askForGroupKey(fetcher: Fetcher, initiativeId: string, body: { proof: string; wordsLocked: string }) {
  return fetcher<{ status: 'waiting' }>(`/initiatives/${initiativeId}/group-keys/request`, { body });
}

export const OWN_COPIES_PER_REQUEST = 1000;

export async function storeOwnGroupKeyCopies(fetcher: Fetcher, initiativeId: string, copies: Array<{ epoch: number; sealedKey: string }>) {
  const ordered = [...copies].sort((a, b) => a.epoch - b.epoch);
  let stored = 0;
  for (let at = 0; at < ordered.length; at += OWN_COPIES_PER_REQUEST) {
    const part = ordered.slice(at, at + OWN_COPIES_PER_REQUEST);
    const res = await fetcher<{ stored: number }>(`/initiatives/${initiativeId}/group-keys/mine`, { method: 'PUT', body: { copies: part } });
    stored += res?.stored ?? 0;
  }
  return { stored };
}

export function getGroupKeyRequests(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ requests: Array<{ id: string; publicKey: string; proof: string; lacks?: number[]; second?: SecondHalfPublic }>; nextMarkInMs?: number | null }>(`/initiatives/${initiativeId}/group-keys/requests`).then(noteRequests);
}

// A member's app answers an ask by handing over the keys sealed to the asker's public key, or refuses it.
export function answerGroupKeyRequest(
  fetcher: Fetcher,
  initiativeId: string,
  requestId: string,
  body: { decision: 'grant'; grants: Array<{ epoch: number; sealedKey: string }>; more?: true } | { decision: 'refuse' },
) {
  return fetcher<{ status: 'granted' | 'refused' }>(`/initiatives/${initiativeId}/group-keys/requests/${requestId}`, { body });
}

export const GRANTS_PER_ANSWER = 1000;

export async function grantGroupKeyRequest(
  fetcher: Fetcher,
  initiativeId: string,
  requestId: string,
  grants: Array<{ epoch: number; sealedKey: string }>,
) {
  const ordered = [...grants].sort((a, b) => a.epoch - b.epoch);
  for (let at = 0; at < ordered.length; at += GRANTS_PER_ANSWER) {
    const part = ordered.slice(at, at + GRANTS_PER_ANSWER);
    const last = at + GRANTS_PER_ANSWER >= ordered.length;
    await answerGroupKeyRequest(fetcher, initiativeId, requestId, last ? { decision: 'grant', grants: part } : { decision: 'grant', grants: part, more: true });
  }
}
