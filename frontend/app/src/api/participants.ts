import { apiFetch, type Fetcher } from './client';
import { usernameHash } from '../crypto/usernameHash';
import { sealedNameBody } from './sealedNameBody';
import type {
  MembersWallPage,
  MembersWallResult,
  ParticipantSelf,
  ParticipantsListResult,
  ParticipantsPage,
  CoOrganizerOutcome,
  MemberKeysBody,
  SignupParams,
  SignupResult,
  UpdateNotifyPreferenceParams,
  UpdateNotifyPreferenceResult,
} from './types';

export function signup(params: SignupParams) {
  return apiFetch<SignupResult>('/participants', { body: params });
}

export function getParticipants(fetcher: Fetcher, initiativeId: string) {
  return fetcher<ParticipantsListResult>(`/initiatives/${initiativeId}/participants`);
}

export function getParticipantsPage(fetcher: Fetcher, initiativeId: string, cursor?: string | null) {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return fetcher<ParticipantsPage>(`/initiatives/${initiativeId}/participants/page${qs}`);
}

export function getMembers(fetcher: Fetcher, initiativeId: string) {
  return fetcher<MembersWallResult>(`/initiatives/${initiativeId}/members`);
}

export function getMembersPage(fetcher: Fetcher, initiativeId: string, cursor?: string | null, limit?: number) {
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  const qs = params.toString();
  return fetcher<MembersWallPage>(`/initiatives/${initiativeId}/members/page${qs ? `?${qs}` : ''}`);
}

export function getSealedUsername(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ sealed: string | null; self: string | null; hasName: boolean; hash?: string | null }>(`/initiatives/${initiativeId}/me/username-sealed`);
}

export function putSealedUsername(fetcher: Fetcher, initiativeId: string, copies: { sealed?: string; self?: string; hash: string }) {
  return fetcher<null>(`/initiatives/${initiativeId}/me/username-sealed`, { method: 'PUT', body: copies });
}

export function getSelf(fetcher: Fetcher) {
  return fetcher<ParticipantSelf>('/participants/me');
}

export function acceptPolicy(
  fetcher: Fetcher,
  acceptedPolicyVersion: string,
  acceptedPolicyTextSha256?: string,
  acceptedPolicyLanguage?: string,
) {
  return fetcher<{ acceptedPolicyVersion: string; changed: boolean }>('/participants/me/accept-policy', {
    body: { acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage },
  });
}

export function updateNotifyPreference(fetcher: Fetcher, params: UpdateNotifyPreferenceParams) {
  return fetcher<UpdateNotifyPreferenceResult>('/participants/me/notify-preference', {
    method: 'PATCH',
    body: params,
  });
}

export async function updateParticipantUsername(fetcher: Fetcher, username: string, initiativeId?: string, usernameSelf?: string) {
  const body = initiativeId
    ? await sealedNameBody(initiativeId, username.trim(), usernameSelf)
    : { username };
  return fetcher<{ username: string | null }>('/participants/me/username', { method: 'PATCH', body });
}

export function updateCoOrganizerEmblem(fetcher: Fetcher, emblem: string | null) {
  return fetcher<{ emblem: string | null }>('/participants/me/emblem', { method: 'PATCH', body: { emblem } });
}

export function updateAvatar(fetcher: Fetcher, avatar: string) {
  return fetcher<{ avatar: string }>('/participants/me/avatar', { method: 'PATCH', body: { avatar } });
}

export function leaveInitiative(fetcher: Fetcher) {
  return fetcher<void>('/participants/me', { method: 'DELETE' });
}

export function inviteCoOrganizer(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ handle: string; state: 'pending' }>(`/initiatives/${initiativeId}/co-organizers`, {
    method: 'POST',
    body: { handle },
  });
}

export function revokeCoOrganizer(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ handle: string; state: 'none' }>(`/initiatives/${initiativeId}/co-organizers/revoke`, {
    method: 'POST',
    body: { handle },
  });
}

export function getCoOrganizerOutcomes(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ outcomes: CoOrganizerOutcome[] }>(`/initiatives/${initiativeId}/co-organizers/outcomes`);
}

export function ackCoOrganizerOutcome(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<void>(`/initiatives/${initiativeId}/co-organizers/ack`, { method: 'POST', body: { handle } });
}

export function answerCoOrganizerInvite(fetcher: Fetcher, accept: boolean) {
  return fetcher<{ state: 'accepted' | 'declined' }>('/participants/me/co-organizer', {
    method: 'POST',
    body: { accept },
  });
}

export function ackCoOrganizerRevoked(fetcher: Fetcher) {
  return fetcher<{ acknowledged: true }>('/participants/me/co-organizer/ack-revoked', { method: 'POST' });
}

export async function requestRecoveryLink(params: { initiativeId: string; username: string }) {
  const initiativeId = params.initiativeId.trim().toLowerCase();
  const body = { initiativeId, usernameHash: await usernameHash(initiativeId, params.username.trim()) };
  return apiFetch<{ accepted: true }>('/auth/participant/recover/contact', { body });
}

export function beginRecoveryWithKey(params: { selector: string; signIn: string }) {
  return apiFetch<{ salt: string; privateKeyByRecovery: string }>('/auth/participant/recover/begin', { body: params });
}

export function redeemRecoveryCodeKeepingKey(params: {
  selector: string;
  signIn: string;
  newPassword: { signIn: string; privateKeyByPassword: string };
  newRecovery: { selector: string; signIn: string; privateKeyByRecovery: string };
}) {
  return apiFetch<{ initiativeId: string; username: string | null }>('/auth/participant/recover', { body: params });
}

export function beginRecoveryLink(params: { token: string }) {
  return apiFetch<{ salt: string }>('/auth/participant/recover/link/begin', { body: params });
}

export function redeemRecoveryLinkWithKeys(params: { token: string; credential: MemberKeysBody }) {
  return apiFetch<{ initiativeId: string; username: string | null }>('/auth/participant/recover/link', { body: params });
}

export function getMyKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ passwordSalt: string; publicKey: string; privateKeyByPassword: string }>(`/initiatives/${initiativeId}/me/keys`);
}

export function regenerateRecoveryCodeWithKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: { signIn: string; recovery: { selector: string; signIn: string; privateKeyByRecovery: string } },
) {
  return fetcher<{ ok: true }>(`/initiatives/${initiativeId}/recovery-code`, { body });
}

export function acknowledgeRecoveryCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ acknowledged: boolean }>(`/initiatives/${initiativeId}/recovery-code/acknowledge`, { body: {} });
}

export async function dismissIdentityNotice(fetcher: Fetcher, initiativeId: string): Promise<{ dismissedAt: string | null }> {
  return fetcher<{ dismissedAt: string | null }>(`/initiatives/${initiativeId}/identity-notice/dismiss`, {
    method: 'POST',
    body: {},
  });
}
