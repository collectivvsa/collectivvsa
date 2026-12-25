// The sign-in flow's state, kept in Redis for ten minutes and usable once: what the flow is for, the
// provider, the PKCE verifier, the nonce and the redirect address. A join also holds the second part of a
// changed invite code, and a membership confirmation the blinded request.
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { SsoProvider } from './providerEndpoints.js';

const STATE_TTL_SECONDS = 10 * 60;

type SsoOrigin = { redirectUri?: string };

export type SsoStateEntry =
  | ({ purpose: 'participant_verify'; initiativeId: string; inviteEnding?: string | null; provider: SsoProvider; verifier: string; nonce: string } & SsoOrigin)
  | ({ purpose: 'organizer_create'; draftToken: string; provider: SsoProvider; verifier: string; nonce: string } & SsoOrigin)
  | ({
      purpose: 'organizer_return';
      returnId: string;
      initiativeId: string;
      provider: SsoProvider;
      verifier: string;
      nonce: string;
    } & SsoOrigin)
  | ({
      purpose: 'membership_verify';
      initiativeId: string;
      provider: SsoProvider;
      verifier: string;
      nonce: string;
      epoch: number;
      blindedMessage: string;
    } & SsoOrigin);

function stateKey(state: string): string {
  return `sso-state:${state}`;
}

export async function createSsoState(redis: Redis, entry: SsoStateEntry): Promise<string> {
  const state = randomBytes(24).toString('base64url');
  await redis.set(stateKey(state), JSON.stringify(entry), 'EX', STATE_TTL_SECONDS);
  return state;
}

export async function consumeSsoState(redis: Redis, state: string): Promise<SsoStateEntry | null> {
  const raw = await redis.getdel(stateKey(state));
  return raw ? (JSON.parse(raw) as SsoStateEntry) : null;
}
