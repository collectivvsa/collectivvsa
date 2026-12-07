import { ApiError, isNetworkFailure, type Fetcher } from '../api/client';
import { requireNewPassword } from './passwordRule';
import {
  beginRecoveryLink,
  beginRecoveryWithKey,
  getMyKeys,
  redeemRecoveryCodeKeepingKey,
  redeemRecoveryLinkWithKeys,
  regenerateRecoveryCodeWithKey,
} from '../api/participants';
import { deriveFromPassword, deriveFromSecret, lockPrivateKey, unlockPrivateKey } from '../crypto/e2ee';
import { newKeys } from '../crypto/memberCredential';
import { newRecoveryCode, parseRecoveryCode } from '../crypto/recoveryCode';

export interface Recovered {
  initiativeId: string;
  username: string | null;
  recoveryCode: string;
}

export const PASSWORD_INCORRECT = 'password_incorrect';

export async function withFreshSelector<T>(attempt: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n += 1) {
    try {
      return await attempt();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'recovery_selector_taken' && n < 2) continue;
      throw err;
    }
  }
}

export async function sendTwiceIfLost<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    if (isNetworkFailure(err)) return send();
    throw err;
  }
}

export async function recoverWithCode(code: string, newPassword: string): Promise<Recovered> {
  requireNewPassword(newPassword);
  const parsed = parseRecoveryCode(code);
  if (!parsed) throw new ApiError(401, 'invalid_code');
  const fromCode = await deriveFromSecret(parsed.secret, 'recovery-code');
  const begun = await beginRecoveryWithKey({ selector: parsed.selector, signIn: fromCode.signIn });
  const key = await unlockPrivateKey(begun.privateKeyByRecovery, fromCode.lockKey, 'recovery-code', true);
  const password = await deriveFromPassword(newPassword, begun.salt);
  const privateKeyByPassword = await lockPrivateKey(key, password.lockKey, 'password');
  return withFreshSelector(async () => {
    const next = newRecoveryCode();
    const fromNext = await deriveFromSecret(next.secret, 'recovery-code');
    const body = {
      selector: parsed.selector,
      signIn: fromCode.signIn,
      newPassword: { signIn: password.signIn, privateKeyByPassword },
      newRecovery: {
        selector: next.selector,
        signIn: fromNext.signIn,
        privateKeyByRecovery: await lockPrivateKey(key, fromNext.lockKey, 'recovery-code'),
      },
    };
    const done = await sendTwiceIfLost(() => redeemRecoveryCodeKeepingKey(body));
    return { ...done, recoveryCode: next.code };
  });
}

export async function resetWithLink(token: string, newPassword: string): Promise<Recovered> {
  requireNewPassword(newPassword);
  for (let attempt = 0; ; attempt += 1) {
    const { salt } = await beginRecoveryLink({ token });
    const { signIn, lockKey } = await deriveFromPassword(newPassword, salt);
    try {
      return await withFreshSelector(async () => {
        const fresh = await newKeys({ salt, signIn, lockKey });
        const done = await redeemRecoveryLinkWithKeys({ token, credential: fresh.body });
        return { ...done, recoveryCode: fresh.recoveryCode };
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'stale_salt' && attempt < 1) continue;
      throw err;
    }
  }
}

export async function settingsCodeNeedsPassword(fetcher: Fetcher, initiativeId: string): Promise<boolean> {
  try {
    await getMyKeys(fetcher, initiativeId);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

export async function newCodeFromSettings(fetcher: Fetcher, initiativeId: string, password?: string): Promise<string> {
  if (password === undefined) {
    throw new ApiError(409, 'not_on_new_scheme');
  }

  const keys = await getMyKeys(fetcher, initiativeId);
  const derived = await deriveFromPassword(password, keys.passwordSalt);
  let key: CryptoKey;
  try {
    key = await unlockPrivateKey(keys.privateKeyByPassword, derived.lockKey, 'password', true);
  } catch {
    throw new ApiError(403, PASSWORD_INCORRECT);
  }
  return withFreshSelector(async () => {
    const next = newRecoveryCode();
    const fromNext = await deriveFromSecret(next.secret, 'recovery-code');
    await regenerateRecoveryCodeWithKey(fetcher, initiativeId, {
      signIn: derived.signIn,
      recovery: {
        selector: next.selector,
        signIn: fromNext.signIn,
        privateKeyByRecovery: await lockPrivateKey(key, fromNext.lockKey, 'recovery-code'),
      },
    });
    return next.code;
  });
}

export async function stepUpProof(fetcher: Fetcher, initiativeId: string, password: string): Promise<{ signIn: string }> {
  let salt: string;
  try {
    salt = (await getMyKeys(fetcher, initiativeId)).passwordSalt;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) throw new ApiError(409, 'not_on_new_scheme');
    throw err;
  }
  return { signIn: (await deriveFromPassword(password, salt)).signIn };
}
