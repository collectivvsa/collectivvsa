// The signed-in member's own name for the screen, and the copy of a new name sealed to their own key for a
// rename.
import { useCallback } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { sealNameForSelf } from '../../crypto/sealedUsername';
import { holdTypedName } from '../../crypto/typedName';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { useOwnName } from '../../crypto/openedNames';
import type { ParticipantSelf } from '../../api/types';

export function useMyName(self: ParticipantSelf | null | undefined, initiativeId: string): string | null {
  const { session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  return useOwnName(self, initiativeId, subjectId);
}

export const KEY_WAIT_MS = 250;
export const KEY_WAIT_TRIES = 40;

// A rename seals the new name to the member's own key, and the typed name becomes the one this app seals.
// Without the key pair after about ten seconds, nothing is sealed.
export function useSealOwnName(initiativeId: string): (name: string) => Promise<string | undefined> {
  const { session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  return useCallback(
    async (name: string) => {
      if (!subjectId) return undefined;
      holdTypedName(initiativeId, subjectId, name);
      for (let tries = 0; ; tries += 1) {
        const privateKey = heldPrivateKey(initiativeId, subjectId);
        const publicKey = heldPublicKey(initiativeId, subjectId);
        if (privateKey && publicKey) return sealNameForSelf(name.trim(), privateKey, publicKey, initiativeId);
        if (tries + 1 >= KEY_WAIT_TRIES) return undefined;
        await new Promise((resolve) => setTimeout(resolve, KEY_WAIT_MS));
      }
    },
    [initiativeId, subjectId],
  );
}
