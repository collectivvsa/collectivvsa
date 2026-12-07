import { ApiError, isNetworkFailure, type Fetcher } from '../api/client';
import {
  beginOrganizerRecovery,
  organizerRecoverKeepingKey,
  redeemOrganizerRecoveryLinkWithKeys,
} from '../api/auth';
import { getOrganizerKeys, regenerateOrganizerRecoveryCodeWithKey } from '../api/initiatives';
import { deriveFromSecret, lockPrivateKey, unlockPrivateKey } from '../crypto/e2ee';
import { newOrganizerKeys } from '../crypto/organizerCredential';
import { newRecoveryCode, parseRecoveryCode } from '../crypto/recoveryCode';
import { sendTwiceIfLost, withFreshSelector } from './memberRecovery';

export interface OrganizerRecovered {
  initiativeId: string;
  organizerKey: string;
  recoveryCode: string;
}

export const ORGANIZER_KEY_INCORRECT = 'organizer_key_incorrect';

interface PendingRedemption {
  signIn: string;
  body: Parameters<typeof organizerRecoverKeepingKey>[0];
  organizerKey: string;
  recoveryCode: string;
}
const pendingRedemptions = new Map<string, PendingRedemption>();

async function sendKept(selector: string, pending: PendingRedemption): Promise<OrganizerRecovered> {
  try {
    const done = await sendTwiceIfLost(() => organizerRecoverKeepingKey(pending.body));
    pendingRedemptions.delete(selector);
    return { initiativeId: done.initiativeId, organizerKey: pending.organizerKey, recoveryCode: pending.recoveryCode };
  } catch (err) {
    if (!isNetworkFailure(err)) pendingRedemptions.delete(selector);
    throw err;
  }
}

export async function recoverOrganizerWithCode(code: string): Promise<OrganizerRecovered> {
  const parsed = parseRecoveryCode(code);
  if (!parsed) throw new ApiError(401, 'invalid_code');
  const fromCode = await deriveFromSecret(parsed.secret, 'recovery-code');
  const kept = pendingRedemptions.get(parsed.selector);
  if (kept && kept.signIn === fromCode.signIn) return sendKept(parsed.selector, kept);
  const begun = await beginOrganizerRecovery({ selector: parsed.selector, signIn: fromCode.signIn });
  const privateKey = await unlockPrivateKey(begun.privateKeyByRecovery, fromCode.lockKey, 'recovery-code', true);
  return withFreshSelector(async () => {
    const fresh = await newOrganizerKeys({ carry: { privateKey, publicKey: begun.publicKey } });
    const body = {
      selector: parsed.selector,
      signIn: fromCode.signIn,
      newKey: { signIn: fresh.body.signIn, privateKeyByKey: fresh.body.privateKeyByKey },
      newRecovery: fresh.body.recovery,
    };
    const pending = { signIn: fromCode.signIn, body, organizerKey: fresh.organizerKey, recoveryCode: fresh.recoveryCode };
    pendingRedemptions.set(parsed.selector, pending);
    return sendKept(parsed.selector, pending);
  });
}

export function forgetPendingRedemptionsForTests(): void {
  pendingRedemptions.clear();
}

export async function resetOrganizerWithLink(token: string): Promise<OrganizerRecovered> {
  return withFreshSelector(async () => {
    const fresh = await newOrganizerKeys();
    const done = await redeemOrganizerRecoveryLinkWithKeys({ token, credential: fresh.body });
    return { initiativeId: done.initiativeId, organizerKey: fresh.organizerKey, recoveryCode: fresh.recoveryCode };
  });
}

export async function organizerCodeNeedsKey(fetcher: Fetcher, initiativeId: string): Promise<boolean> {
  try {
    await getOrganizerKeys(fetcher, initiativeId);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

export async function newOrganizerCodeFromSettings(fetcher: Fetcher, initiativeId: string, organizerKey?: string): Promise<string> {
  if (organizerKey === undefined) throw new ApiError(409, 'not_on_new_scheme');

  const keys = await getOrganizerKeys(fetcher, initiativeId);
  const fromKey = await deriveFromSecret(organizerKey, 'organizer-key');
  let privateKey: CryptoKey;
  try {
    privateKey = await unlockPrivateKey(keys.privateKeyByKey, fromKey.lockKey, 'organizer-key', true);
  } catch {
    throw new ApiError(403, ORGANIZER_KEY_INCORRECT);
  }
  return withFreshSelector(async () => {
    const next = newRecoveryCode();
    const fromNext = await deriveFromSecret(next.secret, 'recovery-code');
    await regenerateOrganizerRecoveryCodeWithKey(fetcher, initiativeId, {
      signIn: fromKey.signIn,
      recovery: {
        selector: next.selector,
        signIn: fromNext.signIn,
        privateKeyByRecovery: await lockPrivateKey(privateKey, fromNext.lockKey, 'recovery-code'),
      },
    });
    return next.code;
  });
}

export async function organizerStepUpProof(fetcher: Fetcher, initiativeId: string, organizerKey: string): Promise<{ signIn: string }> {
  if (!(await organizerCodeNeedsKey(fetcher, initiativeId))) throw new ApiError(409, 'not_on_new_scheme');
  return { signIn: (await deriveFromSecret(organizerKey, 'organizer-key')).signIn };
}
