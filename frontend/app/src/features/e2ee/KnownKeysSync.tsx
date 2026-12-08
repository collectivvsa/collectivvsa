// Loads this member's sealed memory of keys once their own key is held, and every five seconds saves it to
// the server, sealed to their key, when it changed. Renders nothing.
import { useEffect } from 'react';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { loadKnownKeys, saveKnownKeys } from '../../crypto/knownKeys';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';

const SAVE_EVERY_MS = 5_000;
const KEY_WAIT_MS = 500;
const KEY_WAIT_TRIES = 40;
export const LOAD_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

export function KnownKeysSync({ initiativeId }: { initiativeId: string }) {
  const { authFetch, session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    let tries = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const keys = () => {
      const privateKey = heldPrivateKey(initiativeId, subjectId);
      const publicKey = heldPublicKey(initiativeId, subjectId);
      return privateKey && publicKey ? { initiativeId, subjectId, privateKey, publicKey } : null;
    };
    let failures = 0;
    const start = async () => {
      if (cancelled) return;
      const params = keys();
      if (!params) {
        if ((tries += 1) < KEY_WAIT_TRIES && !cancelled) setTimeout(() => void start(), KEY_WAIT_MS);
        return;
      }
      try {
        await loadKnownKeys(authFetch, params);
      } catch {
        if (!cancelled) setTimeout(() => void start(), LOAD_RETRY_MS[Math.min(failures++, LOAD_RETRY_MS.length - 1)]);
        return;
      }
      if (cancelled) return;
      timer = setInterval(() => {
        const now = keys();
        if (now) void saveKnownKeys(authFetch, now);
      }, SAVE_EVERY_MS);
    };
    void start();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      const now = keys();
      if (now) void saveKnownKeys(authFetch, now);
    };
  }, [authFetch, initiativeId, subjectId]);

  return null;
}
