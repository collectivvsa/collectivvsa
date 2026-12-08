// Chooses the QR code the flyer prints, and builds the join link it carries.
import { inviteFragment, type InviteLanguage } from '../../crypto/inviteWords';
import { qrDataUrl } from '../../lib/qrImage';

// The join link is built from this app's own address and the group's code, never taken from the server.
export function joinLinkHere(origin: string, initiativeId: string): string {
  return `${origin}/join/${encodeURIComponent(initiativeId)}`;
}

// With the invite words held here, the QR code is drawn in this browser. Its link carries the words, and
// this app's own signing key fingerprint when it has one, after the "#", so no server is asked to draw
// them. Otherwise the server's image of the bare link is used.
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
