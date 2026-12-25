// The one way the app calls the server. Each call sends JSON, with the access token as a bearer header
// when there is one, and with cookies unless the call is anonymous. A failure comes back as a status and a
// code.
import type { TFunction } from 'i18next';
import { noteRequestSent, requestsHeld, requestsResume } from './quiet';

// The server's address: the configured one, or in a production build the page's own origin.
function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (configured) return configured;
  if (import.meta.env.PROD && typeof self !== 'undefined' && self.location?.origin) {
    return self.location.origin;
  }
  return 'http://localhost:3000';
}

export const API_BASE_URL = resolveApiBaseUrl();

export class ApiError extends Error {
  status: number;
  code: string;
  body: unknown;

  constructor(status: number, code: string, body?: unknown) {
    super(code);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class SessionSupersededError extends Error {
  readonly origin: 'local' | 'foreign';

  constructor(origin: 'local' | 'foreign' = 'local') {
    super('session_superseded');
    this.name = 'SessionSupersededError';
    this.origin = origin;
  }
}

export function isNetworkFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.code === 'network_error' || err.status === 0);
}

export class SubjectChangedError extends Error {
  constructor() {
    super('subject_changed');
    this.name = 'SubjectChangedError';
  }
}

export function supersededByAnotherTab(err: unknown): boolean {
  return err instanceof SessionSupersededError && err.origin === 'foreign';
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  accessToken?: string | null;
  anonymous?: boolean;
}

export type Fetcher = <T>(path: string, options?: ApiFetchOptions) => Promise<T>;

// One attempt, no retry. An anonymous call sends no cookies and is not held back. Every other call waits
// while a vouch scan's quiet window is open.
export const apiFetch: Fetcher = async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { body, accessToken, headers, method, anonymous, ...rest } = options;

  if (!anonymous) {
    if (requestsHeld()) await requestsResume();
    noteRequestSent();
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...rest,
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      credentials: anonymous ? 'omit' : 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network_error');
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
      ? (data as { error: string }).error
      : 'unknown_error';
    throw new ApiError(res.status, code, data);
  }
  return data as T;
};

export function describeError(t: TFunction, err: unknown, genericKey: string): string {
  if (err instanceof ApiError) {
    if (err.code === 'network_error') return t('errors.network');
    if (err.code === 'policy_acceptance_required') return t('errors.policyAcceptanceRequired');
    if (err.code === 'demo_not_recorded') return t('errors.notInDemo');
    if (err.code === 'session_superseded') return t('errors.sessionSuperseded');
    if (err.code === 'update_required') return t('errors.updateRequired');
    if (err.code === 'author_key_mismatch') return t('errors.authorKeyChanged');
    if (err.code === 'too_many_requests') return t('errors.tooManyRequests');
    if (err.code === 'invite_code_changed' || err.code === 'invite_code_not_current') return t('errors.inviteCodeChanged');
    return t(genericKey, { code: err.code });
  }
  return t('errors.network');
}
