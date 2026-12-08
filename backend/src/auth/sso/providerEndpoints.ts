// The Google and Microsoft sign-in endpoints. Microsoft's common endpoint takes any Microsoft account, and
// the tenant is checked after sign-in. A local stand-in provider is never used in production.
export type SsoProvider = 'google' | 'microsoft';

export interface SsoProviderEndpoints {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  issuer?: string;
}

const GOOGLE: SsoProviderEndpoints = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
  issuer: 'https://accounts.google.com',
};

const MICROSOFT: SsoProviderEndpoints = {
  authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  jwksUri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
};

export function getProviderEndpoints(provider: SsoProvider, isProduction: boolean): SsoProviderEndpoints {
  const mockBaseUrl = isProduction ? undefined : process.env.SSO_MOCK_BASE_URL;
  if (mockBaseUrl) {
    return {
      authorizationEndpoint: `${mockBaseUrl}/${provider}/authorize`,
      tokenEndpoint: `${mockBaseUrl}/${provider}/token`,
      jwksUri: `${mockBaseUrl}/${provider}/jwks`,
    };
  }
  return provider === 'google' ? GOOGLE : MICROSOFT;
}
