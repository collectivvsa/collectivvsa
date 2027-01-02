// The member calls: joining, the member lists, the member's own record and settings, leaving, co-organizer
// invitations and recovery. Passwords and recovery codes go only as values derived from them in the
// browser.
import type { QueryClient } from '@tanstack/react-query';
import { apiFetch, type Fetcher } from './client';
import { keepMovedWindow, type MovedWindowMark } from './windowedPages';
import { usernameHash } from '../crypto/usernameHash';
import { sealedNameBody } from './sealedNameBody';
import type { NamedSecondHalf } from '../crypto/secondHalf';
import type { RecoveryKeysBody } from './types';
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

// Joining: the signup token from the verification step proves the right to join.
export function signup(params: SignupParams) {
  return apiFetch<SignupResult>('/participants', { body: params });
}

// The organizers' member list, a page at a time.
export function getParticipants(fetcher: Fetcher, initiativeId: string) {
  return fetcher<ParticipantsListResult>(`/initiatives/${initiativeId}/participants`);
}

export function getParticipantsPage(fetcher: Fetcher, initiativeId: string, cursor?: string | null) {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return fetcher<ParticipantsPage>(`/initiatives/${initiativeId}/participants/page${qs}`);
}

// The members' wall, which any member can see. When the wall or the organizers' list asks again for its
// first page, a reader who has paged on keeps the rows they are reading.
export function getMembers(fetcher: Fetcher, initiativeId: string) {
  return fetcher<MembersWallResult>(`/initiatives/${initiativeId}/members`);
}

export async function getParticipantsKeepingWindow(queryClient: QueryClient, fetcher: Fetcher, initiativeId: string) {
  const fresh = await getParticipants(fetcher, initiativeId);
  return keepMovedWindow(queryClient.getQueryData<ParticipantsListResult & MovedWindowMark>(['participants', initiativeId]), fresh, 'participants');
}
export async function getMembersKeepingWindow(queryClient: QueryClient, fetcher: Fetcher, initiativeId: string) {
  const fresh = await getMembers(fetcher, initiativeId);
  return keepMovedWindow(queryClient.getQueryData<MembersWallResult & MovedWindowMark>(['members', initiativeId]), fresh, 'members');
}

export function getMembersPage(fetcher: Fetcher, initiativeId: string, cursor?: string | null, limit?: number) {
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  const qs = params.toString();
  return fetcher<MembersWallPage>(`/initiatives/${initiativeId}/members/page${qs ? `?${qs}` : ''}`);
}

// The member's own name as their app sealed it: a copy for the group and a copy to their own key. Neither
// opens on the server.
export function getSealedUsername(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ sealed: string | null; self: string | null; hasName: boolean; hash?: string | null }>(`/initiatives/${initiativeId}/me/username-sealed`);
}

export function putSealedUsername(fetcher: Fetcher, initiativeId: string, copies: { sealed?: string; self?: string; hash: string }) {
  return fetcher<null>(`/initiatives/${initiativeId}/me/username-sealed`, { method: 'PUT', body: copies });
}

export function getSelf(fetcher: Fetcher) {
  return fetcher<ParticipantSelf>('/participants/me');
}

// Accepting the policies sends the version, the SHA-256 of the documents this build showed and their
// language, so the server can refuse a version that is not in force.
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

// Renaming: given the group, the new name goes only as its hash with a copy sealed to the member's own
// key. The name is their login, so they then sign in with the new one.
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

// Leaving: asks the server to delete the member's own record and their data, and to end the session.
export function leaveInitiative(fetcher: Fetcher) {
  return fetcher<void>('/participants/me', { method: 'DELETE' });
}

// Co-organizer invitations, addressed by a member's public handle, never by an internal ID. The member
// answers before anything changes.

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

// Asks for a reset link sent to the member's own notification contact, naming them by the hash of their
// username.
export async function requestRecoveryLink(params: { initiativeId: string; username: string }) {
  const initiativeId = params.initiativeId.trim().toLowerCase();
  const body = { initiativeId, usernameHash: await usernameHash(initiativeId, params.username.trim()) };
  return apiFetch<{ accepted: true }>('/auth/participant/recover/contact', { body });
}

// Recovery: the server returns locked keys and salts, and receives only sign-in values and keys locked in
// the browser.

export function beginRecoveryWithKey(params: { selector: string; signIn: string }) {
  return apiFetch<{ salt: string; privateKeyByRecovery: string; second?: NamedSecondHalf }>('/auth/participant/recover/begin', { body: params });
}

export function redeemRecoveryCodeKeepingKey(params: {
  selector: string;
  signIn: string;
  newPassword: { signIn: string; privateKeyByPassword: string; secondByPassword?: string };
  newRecovery: RecoveryKeysBody;
}) {
  return apiFetch<{ initiativeId: string; username: string | null }>('/auth/participant/recover', { body: params });
}

export function beginRecoveryLink(params: { token: string }) {
  return apiFetch<{ salt: string }>('/auth/participant/recover/link/begin', { body: params });
}

export function redeemRecoveryLinkWithKeys(params: { token: string; credential: MemberKeysBody }) {
  return apiFetch<{ initiativeId: string; username: string | null }>('/auth/participant/recover/link', { body: params });
}

// The member's own locked private key, public key and password salt, opened only in their browser.
export function getMyKeys(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ passwordSalt: string; publicKey: string; privateKeyByPassword: string; second?: NamedSecondHalf }>(`/initiatives/${initiativeId}/me/keys`);
}

export function regenerateRecoveryCodeWithKey(
  fetcher: Fetcher,
  initiativeId: string,
  body: { signIn: string; recovery: RecoveryKeysBody },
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
