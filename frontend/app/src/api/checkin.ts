// Strike check-in: the organizers start, show, rotate and stop the check-in code, and a member confirms
// with it.
import { ApiError, type ApiFetchOptions, type Fetcher } from './client';
import type { TokenClaims } from './accessTokenClaims';
import type { CheckinCodeResult, CheckinConfirmResult, CheckinStartResult } from './types';

export function startCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinStartResult>(`/initiatives/${initiativeId}/checkin/start`, { method: 'POST' });
}

export function getCheckinCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinCodeResult>(`/initiatives/${initiativeId}/checkin/code`);
}

export function rotateCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinStartResult>(`/initiatives/${initiativeId}/checkin/rotate`, { method: 'POST' });
}

export function stopCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<void>(`/initiatives/${initiativeId}/checkin/stop`, { method: 'POST' });
}

export function confirmCheckin(fetcher: Fetcher, code: string) {
  return fetcher<CheckinConfirmResult>('/participants/checkin/confirm', { body: { code } });
}

// For the offline queue: a saved code is sent only while the account that saved it is still the one signed
// in.
export function confirmCheckinAs(
  fetchAs: (expected: TokenClaims, path: string, options?: ApiFetchOptions) => Promise<unknown>,
  owner: TokenClaims | null,
  code: string,
): Promise<CheckinConfirmResult> {
  if (!owner) return Promise.reject(new ApiError(401, 'missing_access_token'));
  return fetchAs(owner, '/participants/checkin/confirm', { body: { code } }) as Promise<CheckinConfirmResult>;
}
