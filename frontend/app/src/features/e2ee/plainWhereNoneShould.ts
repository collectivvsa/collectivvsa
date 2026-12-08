// Decides where the app says words were not sealed on the writer's device: any plain words, except in a
// group whose key says it began before sealed messages, where only plain words dated after that count.
import { V313_SEALED_SINCE } from '../../config/features';
import { heldGroupBegan, heldGroupHasKey, heldSession } from '../../crypto/groupKeyStore';

function writtenAfterTheSwitch(writtenAt: string | undefined): boolean {
  if (!V313_SEALED_SINCE || !writtenAt) return false;
  const at = Date.parse(writtenAt);
  return !Number.isNaN(at) && at >= Date.parse(V313_SEALED_SINCE);
}

// Nothing is marked until this app knows the group has a key, and until it can read how the group began,
// any plain words are marked. The date it goes by is the one the server sends.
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
