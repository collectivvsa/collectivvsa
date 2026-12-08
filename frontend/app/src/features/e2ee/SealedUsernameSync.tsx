// Keeps the member's two sealed name copies current from their own app, sealing only a name typed in this
// tab whose hash is the one the server holds. Renders nothing.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { getSealedUsername, getSelf, putSealedUsername } from '../../api/participants';
import { heldGroupKeys, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { keyFingerprint } from '../../crypto/postBinding';
import { openNameForGroup, openNameForSelf, sealNameForGroup, sealNameForSelf, sealedEpochOf } from '../../crypto/sealedUsername';
import { usernameHash } from '../../crypto/usernameHash';
import { subscribeTypedName, typedNames } from '../../crypto/typedName';

const KEY_WAIT_MS = 500;
const KEY_WAIT_TRIES = 40;

// A name counts as the member's current one only if it hashes to the hash the server holds or, with no
// hash, matches the readable name served.
export async function isHeldName(initiativeId: string, name: string, servedHash: string | null, readable: string | null): Promise<boolean> {
  return servedHash ? (await usernameHash(initiativeId, name)) === servedHash : name === readable;
}

// Sends only what is missing or out of date: the own copy when it does not open to the name, and the group
// copy when it is missing, differs, names another key or is under an older group key.
export function SealedUsernameSync({ initiativeId }: { initiativeId: string }) {
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const self = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch), enabled: !!subjectId });
  const readable = self.data?.username ?? null;
  const servedHash = self.data?.name?.hash ?? null;
  const handle = self.data?.handle ?? null;
  const hasSelf = self.data !== undefined;
  const [groupKeysVersion, setGroupKeysVersion] = useState(0);
  useEffect(() => subscribeGroupKeys(() => setGroupKeysVersion((v) => v + 1)), []);
  useEffect(() => subscribeTypedName(() => setGroupKeysVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!subjectId || !handle || !hasSelf) return;
    let cancelled = false;
    let tries = 0;
    const run = async () => {
      const privateKey = heldPrivateKey(initiativeId, subjectId);
      const publicKey = heldPublicKey(initiativeId, subjectId);
      if (!privateKey || !publicKey) {
        if ((tries += 1) < KEY_WAIT_TRIES && !cancelled) setTimeout(() => void run(), KEY_WAIT_MS);
        return;
      }
      let kept: Awaited<ReturnType<typeof getSealedUsername>>;
      try {
        kept = await getSealedUsername(authFetch, initiativeId);
      } catch {
        return;
      }
      if (cancelled || !kept.hasName) return;
      const keys = heldGroupKeys(initiativeId, subjectId);
      const served = kept.hash ?? servedHash;
      const current = async (n: string | null): Promise<string | null> => (n && (await isHeldName(initiativeId, n, served, readable)) ? n : null);
      let found: string | null = null;
      for (const n of typedNames(initiativeId, subjectId)) {
        if ((found = await current(n))) break;
      }
      if (cancelled || !found) return;
      const typed = found;
      const ownCopy = kept.self ? await openNameForSelf(kept.self, privateKey, publicKey, initiativeId) : null;
      const fingerprint = await keyFingerprint(publicKey);
      const groupOpened = kept.sealed && keys && keys.size > 0 ? await openNameForGroup(keys, initiativeId, handle, kept.sealed) : null;
      const groupCopy = groupOpened?.name ?? null;
      const groupUnderOwnKey = groupOpened?.fingerprint === fingerprint;
      const sameName = (n: string | null): n is string => n !== null && n.toLowerCase() === typed.toLowerCase();
      const name = sameName(ownCopy) ? ownCopy : sameName(readable) ? readable : sameName(groupCopy) ? groupCopy : typed;
      if (cancelled) return;
      const copies: { sealed?: string; self?: string; hash: string } = { hash: await usernameHash(initiativeId, name) };
      if (ownCopy !== name) {
        copies.self = await sealNameForSelf(name, privateKey, publicKey, initiativeId);
      }
      if (keys && keys.size > 0) {
        const newest = Math.max(...keys.keys());
        if (groupCopy !== name || !groupUnderOwnKey || sealedEpochOf(kept.sealed) !== newest) copies.sealed = await sealNameForGroup(keys, initiativeId, handle, name, fingerprint);
      }
      if (copies.sealed === undefined && copies.self === undefined && readable !== null && kept.sealed && kept.self) {
        copies.self = await sealNameForSelf(name, privateKey, publicKey, initiativeId);
      }
      if (cancelled || (copies.sealed === undefined && copies.self === undefined)) return;
      try {
        await putSealedUsername(authFetch, initiativeId, copies);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'key_not_newest' && copies.self !== undefined && !cancelled) {
          await putSealedUsername(authFetch, initiativeId, { self: copies.self, hash: copies.hash }).catch(() => undefined);
        }
        if (err instanceof ApiError && err.code === 'name_changed' && !cancelled) {
          void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, readable, servedHash, handle, groupKeysVersion, hasSelf, queryClient]);

  return null;
}
