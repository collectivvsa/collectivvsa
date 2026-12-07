import { ApiError } from './client';
import { NAME_RULE, usernameHash } from '../crypto/usernameHash';
import { SEALING_LOCKED } from '../features/feed/sealedComposer';

export async function sealedNameBody(
  initiativeId: string,
  name: string,
  usernameSelf: string | undefined,
): Promise<{ usernameHash: string; usernameSelf: string }> {
  if (!NAME_RULE.test(name)) throw new ApiError(400, 'invalid_username');
  if (!usernameSelf) throw new ApiError(409, SEALING_LOCKED);
  return { usernameHash: await usernameHash(initiativeId, name), usernameSelf };
}
