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

export class ServerMadeOrganizerSecretError extends Error {
  constructor() {
    super('the server answered with an organizer key or recovery code of its own');
    this.name = 'ServerMadeOrganizerSecretError';
  }
}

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
        purpose: 'organizer-key',
        keys: { publicKey: fresh.body.publicKey, privateKey: fresh.body.privateKeyByKey },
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
