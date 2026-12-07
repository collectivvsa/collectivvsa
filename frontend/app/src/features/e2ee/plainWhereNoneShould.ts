import { V313_SEALED_SINCE } from '../../config/features';
import { heldGroupBegan, heldGroupHasKey, heldSession } from '../../crypto/groupKeyStore';

function writtenAfterTheSwitch(writtenAt: string | undefined): boolean {
  if (!V313_SEALED_SINCE || !writtenAt) return false;
  const at = Date.parse(writtenAt);
  return !Number.isNaN(at) && at >= Date.parse(V313_SEALED_SINCE);
}

export function plainWhereNoneShould(initiativeId: string, item: { sealed: boolean; writtenAt?: string; ours?: boolean }): boolean {
  if (item.sealed || item.ours === true) return false;
  if (heldGroupHasKey(initiativeId) !== true) return false;
  if (heldGroupBegan(initiativeId) === 'before-sealing') return writtenAfterTheSwitch(item.writtenAt);
  return true;
}

export function plainFieldWhereNoneShould(text: string, sealed: boolean, writtenAt?: string): boolean {
  const session = heldSession();
  return !!session && text.trim() !== '' && plainWhereNoneShould(session.initiativeId, { sealed, ...(writtenAt !== undefined ? { writtenAt } : {}) });
}
