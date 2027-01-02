// An organizer's recovery, in the browser. An organizer has no password, so every way back ends with a new
// organizer key and recovery code made here. Only derived values and locked keys are sent.
import { ApiError, isNetworkFailure, type Fetcher } from '../api/client';
import {
  beginOrganizerRecovery,
  organizerRecoverKeepingKey,
  redeemOrganizerRecoveryLinkWithKeys,
} from '../api/auth';
import { getOrganizerKeys, regenerateOrganizerRecoveryCodeWithKey } from '../api/initiatives';
import { deriveFromSecret, lockPrivateKey, publicKeyOf, unlockPrivateKey } from '../crypto/e2ee';
import { carrySecondHalf } from '../crypto/secondHalf';
import { newOrganizerKeys } from '../crypto/organizerCredential';
import { newRecoveryCode, parseRecoveryCode } from '../crypto/recoveryCode';
import { sendTwiceIfLost, withFreshSelector } from './memberRecovery';

export interface OrganizerRecovered {
  initiativeId: string;
  organizerKey: string;
  recoveryCode: string;
}

export const ORGANIZER_KEY_INCORRECT = 'organizer_key_incorrect';

// A recovery whose answer was lost is kept in this tab's memory with its new key and code, so entering the
// same code again resends the same recovery. It is forgotten once the server answers.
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

// With the recovery code: the organizer's private key is opened with the code and locked under a new
// organizer key and a new code made here, so the key pair stays the same.
export async function recoverOrganizerWithCode(code: string): Promise<OrganizerRecovered> {
  const parsed = parseRecoveryCode(code);
  if (!parsed) throw new ApiError(401, 'invalid_code');
  const fromCode = await deriveFromSecret(parsed.secret, 'recovery-code');
  const kept = pendingRedemptions.get(parsed.selector);
  if (kept && kept.signIn === fromCode.signIn) return sendKept(parsed.selector, kept);
  const begun = await beginOrganizerRecovery({ selector: parsed.selector, signIn: fromCode.signIn });
  const privateKey = await unlockPrivateKey(begun.privateKeyByRecovery, fromCode.lockKey, 'recovery-code', true);
  const second = await carrySecondHalf(begun.second, fromCode.secondLock, 'recovery-code', await publicKeyOf(privateKey));
  return withFreshSelector(async () => {
    const fresh = await newOrganizerKeys({ carry: { privateKey, publicKey: begun.publicKey, second } });
    const body = {
      selector: parsed.selector,
      signIn: fromCode.signIn,
      newKey: { signIn: fresh.body.signIn, privateKeyByKey: fresh.body.privateKeyByKey, ...(fresh.body.secondByKey ? { secondByKey: fresh.body.secondByKey } : {}) },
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

// With the email reset link: a new key pair, organizer key and recovery code are all made here.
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

// A new code from Settings: the key is opened with the organizer key and locked under a new code made
// here.
export async function newOrganizerCodeFromSettings(fetcher: Fetcher, initiativeId: string, organizerKey?: string): Promise<string> {
  if (organizerKey === undefined) throw new ApiError(409, 'not_on_new_scheme');

  const keys = await getOrganizerKeys(fetcher, initiativeId);
  const fromKey = await deriveFromSecret(organizerKey, 'organizer-key');
  let privateKey: CryptoKey;
  let second: Awaited<ReturnType<typeof carrySecondHalf>>;
  try {
    privateKey = await unlockPrivateKey(keys.privateKeyByKey, fromKey.lockKey, 'organizer-key', true);
    second = await carrySecondHalf(keys.second, fromKey.secondLock, 'organizer-key', await publicKeyOf(privateKey));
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
        ...(second ? { secondByRecovery: await second.under(fromNext.secondLock, 'recovery-code') } : {}),
      },
    });
    return next.code;
  });
}

// To change the notification contact, the organizer key is proved by its derived sign-in value, and
// nothing is sent if the server says the organizer has no stored key.
export async function organizerStepUpProof(fetcher: Fetcher, initiativeId: string, organizerKey: string): Promise<{ signIn: string }> {
  if (!(await organizerCodeNeedsKey(fetcher, initiativeId))) throw new ApiError(409, 'not_on_new_scheme');
  return { signIn: (await deriveFromSecret(organizerKey, 'organizer-key')).signIn };
}
