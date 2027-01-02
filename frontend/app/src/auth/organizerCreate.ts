// Creating a group: the organizer key, the recovery code and the organizer's key pair are made in this
// browser, and the server is sent only what it stores. The key and code shown are the ones made here.
import { decodeTokenClaims } from '../api/accessTokenClaims';
import type { CreatedInitiativeResult, OrganizerKeysBody } from '../api/types';
import { heldPrivateKey, heldPublicKey, holdAfterSignIn } from '../crypto/memberKeys';
import { makeFirstGroupKey, noteGroupCreatedSealed } from '../crypto/groupKeyStore';
import type { Fetcher } from '../api/client';
import { newOrganizerKeys } from '../crypto/organizerCredential';
import { withFreshSelector } from './memberRecovery';

export type CreatedWithKey = CreatedInitiativeResult & { organizerKey: string; recoveryCode: string };

const nothingToHold = async () => undefined;

function isCreate(result: unknown): result is CreatedInitiativeResult {
  return typeof result === 'object' && result !== null && 'organizerKey' in result && 'accessToken' in result && 'initiativeId' in result;
}

// An answer that carries an organizer key or recovery code of the server's own is refused, never shown.
export class ServerMadeOrganizerSecretError extends Error {
  constructor() {
    super('the server answered with an organizer key or recovery code of its own');
    this.name = 'ServerMadeOrganizerSecretError';
  }
}

// Sends the request with a credential made here. After a create, the organizer's private key is opened
// with the new organizer key and held once the session is in place.
export async function withBrowserOrganizerKey<T>(
  send: (organizerCredential: OrganizerKeysBody) => Promise<T>,
): Promise<{ result: T; holdKeys: () => Promise<void> }> {
  return withFreshSelector(async () => {
    const fresh = await newOrganizerKeys();
    const result = await send(fresh.body);
    if (!isCreate(result)) return { result, holdKeys: nothingToHold };
    if (result.organizerKey !== null || result.recoveryCode !== null) throw new ServerMadeOrganizerSecretError();
    const filled = { ...result, organizerKey: fresh.organizerKey, recoveryCode: fresh.recoveryCode };
    const holdKeys = async () => {
      const subjectId = decodeTokenClaims(result.accessToken)?.sub;
      if (!subjectId) return;
      await holdAfterSignIn({
        initiativeId: result.initiativeId,
        subjectId,
        lockKey: fresh.lockKey,
        secondLock: fresh.secondLock,
        purpose: 'organizer-key',
        keys: {
          publicKey: fresh.body.publicKey, privateKey: fresh.body.privateKeyByKey,
          ...(fresh.body.second ? { second: { ...fresh.body.second, sealed: fresh.body.secondByKey ?? null } } : {}),
        },
        unlockSecret: result.unlockSecret,
      });
    };
    return { result: filled as T, holdKeys };
  });
}

export async function createWithBrowserKey(
  send: (organizerCredential: OrganizerKeysBody) => Promise<CreatedInitiativeResult>,
): Promise<{ result: CreatedWithKey; holdKeys: () => Promise<void> }> {
  const { result, holdKeys } = await withBrowserOrganizerKey(send);
  if (result.organizerKey === null || result.recoveryCode === null) throw new Error('a create answered without a key');
  return { result: result as CreatedWithKey, holdKeys };
}

// Right after the create, makes the group's first key and invite words in this browser, waiting up to ten
// seconds for the organizer's key to be held. Otherwise the dashboard makes them.
export async function startGroupKey(fetcher: Fetcher, initiativeId: string, accessToken: string): Promise<number[] | null> {
  noteGroupCreatedSealed(initiativeId);
  const subjectId = decodeTokenClaims(accessToken)?.sub;
  if (!subjectId) return null;
  for (let tries = 0; tries < 40; tries += 1) {
    const privateKey = heldPrivateKey(initiativeId, subjectId);
    const publicKey = heldPublicKey(initiativeId, subjectId);
    if (privateKey && publicKey) {
      try {
        return await makeFirstGroupKey(fetcher, { initiativeId, subjectId, privateKey, publicKey }, true);
      } catch {
        return null;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}
