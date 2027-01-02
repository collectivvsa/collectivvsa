// The calls for signing in, refreshing and signing out, email and sent codes, single sign-on, and an
// organizer's recovery and return. A password or organizer key is never sent, only a sign-in value derived
// from it.
import { apiFetch } from './client';

export interface SsoAvailability {
  google: boolean;
  microsoft: boolean;
}

export function getSsoAvailability(): Promise<SsoAvailability> {
  return apiFetch<SsoAvailability>('/auth/sso/availability', { anonymous: true });
}

// Asks this app's server, not the provider, whether the employer's domain uses Microsoft, so the lookup
// does not go from the organizer's browser to the provider. The answer only adds sign-in options.
export interface WorkplaceProviders {
  google: null;
  microsoft: boolean | null;
}

export function getWorkplaceProviders(domain: string): Promise<WorkplaceProviders> {
  return apiFetch<WorkplaceProviders>(`/auth/sso/workplace-providers?domain=${encodeURIComponent(domain)}`);
}
import { withRefreshLock } from './refreshLock';
import { usernameHash } from '../crypto/usernameHash';
import type { AccessTokenResult, EmailConfirmResult, EmailStartResult, SsoCallbackResult, SubjectRole, OrganizerKeysBody, RecoveryKeysBody } from './types';
import type { NamedSecondHalf } from '../crypto/secondHalf';

// Calls that set a refresh cookie run under the same lock as refresh, so only one changes the cookie at a
// time.

// Each sign-in and refresh says this app reads what is locked with both kinds of key. The server asks an app that does not
// to update, if the member has a second key.
const READS_NEWER_FORMS = '?forms=2';

export function organizerLogin(params: { initiativeId: string; signIn: string }) {
  return withRefreshLock(() => apiFetch<AccessTokenResult>(`/auth/organizer/login${READS_NEWER_FORMS}`, { body: params }));
}

// An organizer's recovery: the first step returns their private key locked by the recovery code. The
// second sends a new organizer key's sign-in value and the same private key locked under the new key and
// under a new code.

export function beginOrganizerRecovery(params: { selector: string; signIn: string }) {
  return apiFetch<{ initiativeId: string; publicKey: string; privateKeyByRecovery: string; second?: NamedSecondHalf }>('/auth/organizer/recover/begin', { body: params });
}

export function organizerRecoverKeepingKey(params: {
  selector: string;
  signIn: string;
  newKey: { signIn: string; privateKeyByKey: string; secondByKey?: string };
  newRecovery: RecoveryKeysBody;
}) {
  return apiFetch<{ initiativeId: string }>('/auth/organizer/recover', { body: params });
}

export function redeemOrganizerRecoveryLinkWithKeys(params: { token: string; credential: OrganizerKeysBody }) {
  return apiFetch<{ initiativeId: string }>('/auth/organizer/recover/link', { body: params });
}

// Asks for a recovery link sent to the organizer's own notification contact.
export function requestOrganizerRecoveryLink(params: { initiativeId: string }) {
  return apiFetch<{ accepted: true }>('/auth/organizer/recover/contact', { body: params });
}

// A former organizer's return. None of these calls signs anyone in: they describe, open and prove a
// request to rejoin as a member.

export type ReturnMethod = 'work' | 'contact' | 'key';

export interface ReturnStatus {
  memberLogin: boolean;
  username: string | null;
  hasName?: boolean;
  nameSelf?: string | null;
  nameHash?: string | null;
  workProof: 'email_code' | 'sso_google' | 'sso_microsoft' | null;
  contactProof: boolean;
  attemptsLeft: number;
  request: { id: string; method: ReturnMethod; status: 'awaiting_proof' | 'pending'; eligibleAt: string | null } | null;
  lastStopped: boolean;
  waits: { verifiedDays: number; keyOnlyDays: number };
}

export interface ReturnProved {
  status: 'pending';
  initiativeId: string;
  eligibleAt: string;
  username: string | null;
}

export type RetiredKeyProof = { signIn: string };

export function organizerReturnStatus(params: { initiativeId: string } & RetiredKeyProof) {
  return apiFetch<ReturnStatus & { keys?: { publicKey: string; privateKeyByKey: string; second?: NamedSecondHalf } }>('/auth/organizer/return/status', { body: params });
}

export function openOrganizerReturn(params: { initiativeId: string; method: ReturnMethod; usernameHash?: string; usernameSelf?: string } & RetiredKeyProof & {
  pending: { signIn: string; salt: string; privateKeyByPassword?: string; secondByPassword?: string };
}) {
  return apiFetch<{
    returnRef: string;
    method: ReturnMethod;
    status: 'awaiting_proof' | 'pending';
    eligibleAt: string | null;
    username: string | null;
  }>('/auth/organizer/return', { body: params });
}

export function startReturnEmail(params: { returnRef: string; email: string }) {
  return apiFetch<EmailStartResult>('/auth/organizer/return/email/start', { body: params });
}

export function confirmReturnEmail(params: { challengeId: string; code: string }) {
  return apiFetch<ReturnProved>('/auth/organizer/return/email/confirm', { body: params });
}

export function redeemReturnLink(params: { token: string }) {
  return apiFetch<ReturnProved>('/auth/organizer/return/link', { body: params });
}

// Refresh and sign-out send no body: the browser sends that role's refresh cookie.
export function organizerRefresh() {
  return apiFetch<AccessTokenResult>(`/auth/organizer/refresh${READS_NEWER_FORMS}`, { method: 'POST' });
}

export function organizerLogout() {
  return apiFetch<void>('/auth/organizer/logout', { method: 'POST' });
}

// A member's sign-in sends the username's hash, never the name, and the password's sign-in value, never
// the password.
export async function participantLogin(params: {
  initiativeId: string;
  username: string;
  signIn: string;
}) {
  const { username, ...rest } = params;
  const body = { ...rest, usernameHash: await usernameHash(params.initiativeId, username) };
  return withRefreshLock(() => apiFetch<AccessTokenResult>(`/auth/participant/login${READS_NEWER_FORMS}`, { body }));
}

// The password's salt is asked for by the username's hash.
export async function participantPrelogin(params: { initiativeId: string; username: string }) {
  const body = { initiativeId: params.initiativeId, usernameHash: await usernameHash(params.initiativeId, params.username) };
  return apiFetch<{ salt: string }>('/auth/participant/prelogin', { body });
}

export function participantRefresh() {
  return apiFetch<AccessTokenResult>(`/auth/participant/refresh${READS_NEWER_FORMS}`, { method: 'POST' });
}

export function participantLogout() {
  return apiFetch<void>('/auth/participant/logout', { method: 'POST' });
}

export function refreshFor(role: SubjectRole) {
  return role === 'organizer' ? organizerRefresh() : participantRefresh();
}

export function logoutFor(role: SubjectRole) {
  return role === 'organizer' ? organizerLogout() : participantLogout();
}

// Joining by work email: the address is sent so a code is mailed to it, then that code is sent back to
// confirm.
export function emailStart(params: { initiativeId: string; email: string; inviteEnding?: string }) {
  return apiFetch<EmailStartResult>('/auth/email/start', { body: params });
}

export function emailConfirm(params: { challengeId: string; code: string }) {
  return apiFetch<EmailConfirmResult>('/auth/email/confirm', { body: params });
}

// Joining by a sent code: the server gives four words for the member to email from their work address,
// then the confirm sends the saved message's signed header lines and, when given, its body.
export function sentCodeStart(params: { initiativeId: string; lang: 'en' | 'es'; category: WordKind; inviteEnding?: string }) {
  return apiFetch<{ challengeId: string; words: string[] }>('/auth/email/sent/start', { body: params });
}

export const WORD_KINDS = ['mixed', 'shopping', 'meals', 'plans', 'workday', 'home', 'trip'] as const;
export type WordKind = (typeof WORD_KINDS)[number];

export function sentCodeNewWords(params: { challengeId: string; lang: 'en' | 'es'; category: WordKind; index?: number }) {
  return apiFetch<{ words: string[] }>('/auth/email/sent/words', { body: params, anonymous: true });
}

export function sentCodeConfirm(params: { challengeId: string; headers: string; body?: string }) {
  return apiFetch<EmailConfirmResult>('/auth/email/sent/confirm', { body: params });
}

// The single sign-on return. A create's browser-made credential goes in the request body, never in the
// address.
export function ssoCallback(params: { code: string; state: string; organizerCredential?: OrganizerKeysBody }) {
  if (params.organizerCredential) {
    return withRefreshLock(() => apiFetch<SsoCallbackResult>('/auth/sso/callback', { body: params }));
  }
  const query = new URLSearchParams({ code: params.code, state: params.state }).toString();
  return withRefreshLock(() => apiFetch<SsoCallbackResult>(`/auth/sso/callback?${query}`, { method: 'GET' }));
}

// Verifying a code-only membership by single sign-on: sent with no cookie, during the quiet window.
export function membershipSsoCallback(params: { code: string; state: string }) {
  const query = new URLSearchParams(params).toString();
  return apiFetch<SsoCallbackResult>(`/auth/sso/callback?${query}`, { method: 'GET', anonymous: true });
}
