// The team key: every member reads its public halves, and the organizing team also gets its private halves
// sealed under the room key. Also the team's signing keys and its confirmations of members' new keys.
import type { Fetcher } from './client';
import type { SecondHalfPublic } from '../crypto/secondHalf';

export interface TeamKeyEpoch {
  epoch: number;
  publicKey: string;
  verifyKey: string;
  roomEpoch: number;
  groupEpoch: number;
  groupTag: string;
  signature: string | null;
  makerSignature: string | null;
  sealedPrivate?: string;
  second?: SecondHalfPublic & { sealed?: string };
}

export interface TeamSigner {
  handle: string;
  signPublicKey: string;
}

export interface TeamKeyState {
  epochs: TeamKeyEpoch[];
  signers: TeamSigner[];
  mySigningKey?: { publicKey: string; privateLocked: string } | null;
  lead: boolean;
  readsBoth?: true;
  renewDue: boolean;
  canRestart: boolean;
  confirmations?: KeyConfirmation[];
}

export interface KeyConfirmation {
  handle: string;
  fingerprint: string;
  epoch: number;
  signature: string;
}

export function postKeyConfirmation(fetcher: Fetcher, initiativeId: string, body: KeyConfirmation) {
  return fetcher<{ confirmed: boolean }>(`/initiatives/${initiativeId}/key-confirmations`, { body });
}

export function putTeamWriteState(fetcher: Fetcher, initiativeId: string, canWrite: boolean) {
  return fetcher<{ stored: boolean }>(`/initiatives/${initiativeId}/team-write-state`, { method: 'PUT', body: { canWrite } });
}

export function getTeamKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<TeamKeyState>(`/initiatives/${initiativeId}/team-keys`);
}

// A lead's app adds the ML-KEM half to a team key that has none, sealed under the room key.
export function addTeamKeySecondHalf(fetcher: Fetcher, initiativeId: string, epoch: number, body: SecondHalfPublic & { sealed: string }) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/team-keys/${epoch}/second-half`, { body });
}

export function createTeamKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: {
    epoch: number; publicKey: string; verifyKey: string; sealedPrivate: string; roomEpoch: number; groupEpoch: number; groupTag: string; signature?: string;
    makerSignature: string;
  },
) {
  return fetcher<{ epoch: number }>(`/initiatives/${initiativeId}/team-keys`, { body });
}

export function putTeamSigningKey(fetcher: Fetcher, initiativeId: string, body: { publicKey: string; privateLocked: string; replaces: string | null }) {
  return fetcher<{ stored: true }>(`/initiatives/${initiativeId}/team-signing-key`, { method: 'PUT', body });
}
