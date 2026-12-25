// Chooses the QR code the flyer prints, and builds the join link it carries.
import { inviteFragment, type InviteLanguage } from '../../crypto/inviteWords';
import { qrDataUrl } from '../../lib/qrImage';
import { formatInviteCode } from '../../auth/signInIdentifier';

// The join link is built from this app's own address and the group's code, never taken from the server. Only
// the second part of a changed code comes from the server, and only in its exact shape.
export function joinLinkHere(origin: string, initiativeId: string, ending: string | null = null): string {
  return `${origin}/join/${encodeURIComponent(formatInviteCode(initiativeId, ending))}`;
}

// With the invite words held here, the QR code is drawn in this browser. Its link carries the words, and
// this app's own signing key fingerprint when it has one, after the "#", so no server is asked to draw
// them. Otherwise the server's image of the bare link is used.
export function flyerQrSrc(
  joinQr: { qrCodePngBase64: string },
  link: { origin: string; initiativeId: string; ending?: string | null },
  secret: readonly number[] | null,
  language: InviteLanguage,
  signerFingerprint: string | null = null,
): string {
  return secret
    ? qrDataUrl(`${joinLinkHere(link.origin, link.initiativeId, link.ending ?? null)}#${inviteFragment(secret, language, signerFingerprint)}`)
    : `data:image/png;base64,${joinQr.qrCodePngBase64}`;
}
