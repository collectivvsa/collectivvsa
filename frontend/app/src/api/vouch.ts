// Joining with the invite code alone, and vouching: the phone's join puzzle, a lead's short-lived vouch
// code, and blind signatures asked for with no session, so the signing request names nobody.
import { API_BASE_URL, ApiError, apiFetch, type Fetcher } from './client';
import { withRefreshLock } from './refreshLock';
import type { CreatedInitiativeResult, OrganizerKeysBody } from './types';
import type { WordKind } from './auth';

export interface JoinPuzzle {
  salt: string;
  difficulty: number;
  expires: number;
  mac: string;
}

export interface SolvedJoinPuzzle extends JoinPuzzle {
  nonce: string;
}

export interface PhoneToken {
  epoch: number;
  message: string;
  signature: string;
}

// Creating a group with no work-account check, with the same attestations and policy acceptance as every
// create and a credential made in the browser.
export function createInPersonInitiative(params: {
  title: string;
  hasExistingUnion: boolean;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
  organizerCredential?: OrganizerKeysBody;
}) {
  return withRefreshLock(() => apiFetch<CreatedInitiativeResult>('/initiatives/in-person', { body: params }));
}

// A code-only join: the phone solves a work puzzle first, and gets the ordinary signup token.
export function getJoinPuzzle(initiativeId: string, inviteEnding: string | null = null) {
  return apiFetch<JoinPuzzle & { slow: boolean }>(`/initiatives/${initiativeId}/join-puzzle`, inviteEnding === null ? {} : { body: { inviteEnding } });
}

export function codeJoin(initiativeId: string, puzzle: SolvedJoinPuzzle, inviteEnding: string | null = null, joinPass?: PhoneToken) {
  return apiFetch<{ signupToken: string }>(`/initiatives/${initiativeId}/code-join`, {
    body: { puzzle, ...(inviteEnding === null ? {} : { inviteEnding }), ...(joinPass ? { joinPass } : {}) },
  });
}

export interface JoiningSettings {
  codeIsEnough: boolean;
  codeJoinPaused: boolean;
  postingConfirmedOnly: boolean;
}

export function setJoiningSettings(fetcher: Fetcher, initiativeId: string, patch: Partial<JoiningSettings>) {
  return fetcher<JoiningSettings>(`/initiatives/${initiativeId}/joining`, { method: 'PATCH', body: patch });
}

// The main organizer changes a leaked invite code. The answer is its new second part.
export function changeInviteCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ inviteEnding: string }>(`/initiatives/${initiativeId}/invite-code/change`, { method: 'POST' });
}

// A lead's short-lived vouch code and its QR link.
export function mintVouchCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{
    code: string;
    epoch: number;
    expiresAt: string;
    remaining: number;
    limit: number;
    link: string;
    qrCodePngBase64: string;
  }>(
    `/initiatives/${initiativeId}/vouch/code`,
    { method: 'POST' },
  );
}

export function vouchCodeStatus(fetcher: Fetcher, initiativeId: string, code: string) {
  return fetcher<{ status: 'live' | 'saved' | 'expired'; remaining: number; limit: number }>(
    `/initiatives/${initiativeId}/vouch/code/${encodeURIComponent(code)}`,
  );
}

export function getWeeklyVouches(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ week: number; leads: Array<{ handle: string; count: number }> }>(`/initiatives/${initiativeId}/vouch/weekly`);
}

// The group's public signing keys, the same for everyone, fetched with no cookie.
export function getVouchKeys(initiativeId: string) {
  return apiFetch<{ epochs: Array<{ epoch: number; vouch: string | null; joinPass: string | null }> }>(
    `/initiatives/${initiativeId}/vouch/keys`,
    { anonymous: true },
  );
}

// Trades a vouch code for two blind signatures, sent with no cookie and no access token, so the request
// names nobody.
export async function signVouch(body: {
  initiativeId: string;
  code: string;
  epoch: number;
  blindedVouch: string;
  blindedPass: string;
}): Promise<{ epoch: number; vouchSignature: string; passSignature: string }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/vouch/sign`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error');
  }
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new ApiError(res.status, typeof data?.error === 'string' ? data.error : 'unknown_error', data);
  return data as unknown as { epoch: number; vouchSignature: string; passSignature: string };
}

// Verifying a code-only membership later by work email or sent words: sent with no cookie and no session,
// and the server signs the phone's blinded request.
export function startMembershipEmail(params: { initiativeId: string; email: string }) {
  return apiFetch<{ challengeId: string }>('/auth/membership/email/start', { body: params, anonymous: true });
}

export function confirmMembershipEmail(params: { challengeId: string; code: string; epoch: number; blindedMessage: string }) {
  return apiFetch<{ epoch: number; signature: string }>('/auth/membership/email/code', { body: params, anonymous: true });
}

export function startMembershipSent(params: { initiativeId: string; lang: 'en' | 'es'; category: WordKind }) {
  return apiFetch<{ challengeId: string; words: string[] }>('/auth/membership/email/sent/start', { body: params, anonymous: true });
}

export function confirmMembershipSent(params: { challengeId: string; headers: string; body?: string; epoch: number; blindedMessage: string }) {
  return apiFetch<{ epoch: number; signature: string }>('/auth/membership/email/sent/confirm', { body: params, anonymous: true });
}

// Attaches a finished vouch to the member's own seat.
export function redeemVouch(fetcher: Fetcher, initiativeId: string, token: PhoneToken) {
  return fetcher<{ status: 'confirmed' | 'already_confirmed' }>(`/initiatives/${initiativeId}/vouch/redeem`, { body: token });
}
