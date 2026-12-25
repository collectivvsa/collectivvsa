// The flyer's QR code and the link it carries, worked out in this browser. The flyer and the dashboard's
// card for inviting the first coworkers both use it, so the two always carry the same link.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getJoinQr } from '../../api/initiatives';
import { endingFrom, formatInviteCode } from '../../auth/signInIdentifier';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { heldInviteSecret } from '../../crypto/groupKeyStore';
import { inviteFragment, inviteSecretFromText, inviteSecretText, inviteWords, type InviteLanguage } from '../../crypto/inviteWords';
import { heldSigningKey, useTeamKeys } from '../../crypto/teamKeyStore';
import { keyFingerprint } from '../../crypto/postBinding';
import { flyerQrSrc, joinLinkHere } from './flyerQr';

function useFingerprint(publicKey: string | null): string | null {
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setFingerprint(null);
    if (publicKey) void keyFingerprint(publicKey).then((f) => !cancelled && setFingerprint(f));
    return () => {
      cancelled = true;
    };
  }, [publicKey]);
  return fingerprint;
}

export function useJoinQr(initiativeId: string) {
  const { i18n } = useTranslation();
  const { authFetch, session } = useAuth();
  const query = useQuery({ queryKey: ['join-qr', initiativeId], queryFn: () => getJoinQr(authFetch, initiativeId) });
  const subject = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const secret = subject ? heldInviteSecret(initiativeId, subject) : null;
  const language: InviteLanguage = i18n.language.startsWith('es') ? 'es' : 'en';
  const words = secret ? inviteWords(secret, language).join(' ') : null;
  const secretText = secret ? inviteSecretText(secret) : null;
  useTeamKeys();
  const signing = subject ? heldSigningKey(initiativeId, subject) : null;
  const signerFingerprint = useFingerprint(signing?.publicKey ?? null);
  const origin = window.location.origin;
  const ending = endingFrom(query.data?.inviteEnding);
  const qrSrc = useMemo(
    () => (query.data
      ? flyerQrSrc(query.data, { origin, initiativeId, ending }, secretText ? inviteSecretFromText(secretText) : null, language, signerFingerprint)
      : null),
    [query.data, secretText, language, initiativeId, ending, signerFingerprint, origin],
  );
  const link = useMemo(() => {
    if (!query.data) return null;
    const held = secretText ? inviteSecretFromText(secretText) : null;
    return held ? `${joinLinkHere(origin, initiativeId, ending)}#${inviteFragment(held, language, signerFingerprint)}` : query.data.joinUrl;
  }, [query.data, secretText, language, initiativeId, ending, signerFingerprint, origin]);
  const printedUrl = query.data ? (secretText ? joinLinkHere(origin, initiativeId, ending) : query.data.joinUrl) : null;
  const code = query.data ? formatInviteCode(initiativeId, ending) : null;
  return { query, qrSrc, link, printedUrl, words, code };
}

// The invite code for an organizer's own screen. The group's summary says only that it was changed, so the
// whole code is asked for, from the route that answers the organizing team alone, once there is more to it.
export function useInviteCode(initiativeId: string, changed: boolean): string | null {
  const { authFetch } = useAuth();
  const { data } = useQuery({ queryKey: ['join-qr', initiativeId], queryFn: () => getJoinQr(authFetch, initiativeId), enabled: changed });
  if (!changed) return initiativeId;
  const ending = endingFrom(data?.inviteEnding);
  return ending === null ? null : formatInviteCode(initiativeId, ending);
}
