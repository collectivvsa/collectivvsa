// In the member's own app, seals their private bookmark names written before sealed messages began, to
// their own key and marked as history. Renders nothing.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { OWN_BOOKMARK_PAGE, getOwnBookmarksForHistory, sealOwnBookmarksForHistory } from '../../api/history';
import { subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { heldOwnPair, sealOwnBookmarkName } from '../../crypto/ownBookmarkNames';
import { historyMayBeSealed, writtenBefore } from './sealGroupHistory';

const done = new Set<string>();

export function resetOwnBookmarkSealing(): void {
  done.clear();
}

export function OwnBookmarkSealing({ initiativeId }: { initiativeId: string }) {
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [keysVersion, setKeysVersion] = useState(0);
  useEffect(() => subscribeGroupKeys(() => setKeysVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!subjectId) return;
    const own = heldOwnPair(initiativeId);
    if (!own || own.subjectId !== subjectId || !historyMayBeSealed(initiativeId)) return;
    const run = `${initiativeId}|${subjectId}|${own.publicKey}`;
    if (done.has(run)) return;
    done.add(run);
    // Each batch is sent only while this app holds the same key pair for the same member, and names that
    // key for the server to check.
    const stillOurs = () => {
      const now = heldOwnPair(initiativeId);
      return now !== null && now.subjectId === subjectId && now.publicKey === own.publicKey;
    };
    void (async () => {
      const { items } = await getOwnBookmarksForHistory(authFetch, initiativeId);
      const sealed: Array<{ postId: string; digest: string; sealed: string }> = [];
      for (const b of items) {
        if (!writtenBefore(b.createdAt)) continue;
        sealed.push({ postId: b.postId, digest: b.digest, sealed: await sealOwnBookmarkName(b.text, own, initiativeId, b.postId, b.channel, { history: true }) });
      }
      for (let i = 0; i < sealed.length; i += OWN_BOOKMARK_PAGE) {
        if (!stillOurs()) throw new Error('the session or the key changed');
        await sealOwnBookmarksForHistory(authFetch, initiativeId, own.publicKey, sealed.slice(i, i + OWN_BOOKMARK_PAGE));
      }
      if (sealed.length > 0) void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
    })().catch(() => {
      done.delete(run);
    });
  }, [authFetch, initiativeId, subjectId, keysVersion, queryClient]);

  return null;
}
