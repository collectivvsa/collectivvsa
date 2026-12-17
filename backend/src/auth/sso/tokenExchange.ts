// Trades the sign-in code for the provider's ID token, sending the PKCE verifier, with a ten-second limit.
// Only the ID token is read from the reply.
export interface ExchangeCodeParams {
  tokenEndpoint: string;
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
}

export class SsoCodeRefusedError extends Error {
  constructor(readonly providerStatus: number) {
    super(`SSO token exchange refused with status ${providerStatus}`);
    this.name = 'SsoCodeRefusedError';
  }
}

export async function exchangeCodeForIdToken(params: ExchangeCodeParams): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });

  const res = await fetch(params.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status >= 400 && res.status < 500) {
    throw new SsoCodeRefusedError(res.status);
  }
  if (!res.ok) {
    throw new Error(`SSO token exchange failed with status ${res.status}`);
  }

  const json = (await res.json()) as { id_token?: string };
  if (!json.id_token) {
    throw new Error('SSO token exchange response missing id_token');
  }
  return json.id_token;
}
