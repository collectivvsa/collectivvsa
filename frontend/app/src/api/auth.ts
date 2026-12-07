import { apiFetch } from './client';

export interface SsoAvailability {
  google: boolean;
  microsoft: boolean;
}

export function getSsoAvailability(): Promise<SsoAvailability> {
  return apiFetch<SsoAvailability>('/auth/sso/availability', { anonymous: true });
}

export interface WorkplaceProviders {
  google: null;
  microsoft: boolean | null;
}

export function getWorkplaceProviders(domain: string): Promise<WorkplaceProviders> {
  return apiFetch<WorkplaceProviders>(`/auth/sso/workplace-providers?domain=${encodeURIComponent(domain)}`);
}
import { withRefreshLock } from './refreshLock';
import { usernameHash } from '../crypto/usernameHash';
import type { AccessTokenResult, EmailConfirmResult, EmailStartResult, SsoCallbackResult, SubjectRole, OrganizerKeysBody } from './types';

export function organizerLogin(params: { initiativeId: string; signIn: string }) {
  return withRefreshLock(() => apiFetch<AccessTokenResult>('/auth/organizer/login', { body: params }));
}

export function beginOrganizerRecovery(params: { selector: string; signIn: string }) {
  return apiFetch<{ initiativeId: string; publicKey: string; privateKeyByRecovery: string }>('/auth/organizer/recover/begin', { body: params });
}

export function organizerRecoverKeepingKey(params: {
  selector: string;
  signIn: string;
  newKey: { signIn: string; privateKeyByKey: string };
  newRecovery: { selector: string; signIn: string; privateKeyByRecovery: string };
}) {
  return apiFetch<{ initiativeId: string }>('/auth/organizer/recover', { body: params });
}

export function redeemOrganizerRecoveryLinkWithKeys(params: { token: string; credential: OrganizerKeysBody }) {
  return apiFetch<{ initiativeId: string }>('/auth/organizer/recover/link', { body: params });
}

export function requestOrganizerRecoveryLink(params: { initiativeId: string }) {
  return apiFetch<{ accepted: true }>('/auth/organizer/recover/contact', { body: params });
}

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
  return apiFetch<ReturnStatus & { keys?: { publicKey: string; privateKeyByKey: string } }>('/auth/organizer/return/status', { body: params });
}

export function openOrganizerReturn(params: { initiativeId: string; method: ReturnMethod; usernameHash?: string; usernameSelf?: string } & RetiredKeyProof & {
  pending: { signIn: string; salt: string; privateKeyByPassword?: string };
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

export function organizerRefresh() {
  return apiFetch<AccessTokenResult>('/auth/organizer/refresh', { method: 'POST' });
}

export function organizerLogout() {
  return apiFetch<void>('/auth/organizer/logout', { method: 'POST' });
}

export async function participantLogin(params: {
  initiativeId: string;
  username: string;
  signIn: string;
}) {
  const { username, ...rest } = params;
  const body = { ...rest, usernameHash: await usernameHash(params.initiativeId, username) };
  return withRefreshLock(() => apiFetch<AccessTokenResult>('/auth/participant/login', { body }));
}

export async function participantPrelogin(params: { initiativeId: string; username: string }) {
  const body = { initiativeId: params.initiativeId, usernameHash: await usernameHash(params.initiativeId, params.username) };
  return apiFetch<{ salt: string; convert: boolean }>('/auth/participant/prelogin', { body });
}

export function participantRefresh() {
  return apiFetch<AccessTokenResult>('/auth/participant/refresh', { method: 'POST' });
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

export function emailStart(params: { initiativeId: string; email: string }) {
  return apiFetch<EmailStartResult>('/auth/email/start', { body: params });
}

export function emailConfirm(params: { challengeId: string; code: string }) {
  return apiFetch<EmailConfirmResult>('/auth/email/confirm', { body: params });
}

export function sentCodeStart(params: { initiativeId: string; lang: 'en' | 'es'; category: WordKind }) {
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

export function ssoCallback(params: { code: string; state: string; organizerCredential?: OrganizerKeysBody }) {
  if (params.organizerCredential) {
    return withRefreshLock(() => apiFetch<SsoCallbackResult>('/auth/sso/callback', { body: params }));
  }
  const query = new URLSearchParams({ code: params.code, state: params.state }).toString();
  return withRefreshLock(() => apiFetch<SsoCallbackResult>(`/auth/sso/callback?${query}`, { method: 'GET' }));
}

export function membershipSsoCallback(params: { code: string; state: string }) {
  const query = new URLSearchParams(params).toString();
  return apiFetch<SsoCallbackResult>(`/auth/sso/callback?${query}`, { method: 'GET', anonymous: true });
}
