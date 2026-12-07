import { inviteFragment, type InviteLanguage } from '../../crypto/inviteWords';
import { qrDataUrl } from '../../lib/qrImage';

export function joinLinkHere(origin: string, initiativeId: string): string {
  return `${origin}/join/${encodeURIComponent(initiativeId)}`;
}

export function flyerQrSrc(
  joinQr: { qrCodePngBase64: string },
  link: { origin: string; initiativeId: string },
  secret: readonly number[] | null,
  language: InviteLanguage,
  signerFingerprint: string | null = null,
): string {
  return secret
    ? qrDataUrl(`${joinLinkHere(link.origin, link.initiativeId)}#${inviteFragment(secret, language, signerFingerprint)}`)
    : `data:image/png;base64,${joinQr.qrCodePngBase64}`;
}
