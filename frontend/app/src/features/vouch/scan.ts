// One vouch scan, shared by the camera page and the in-app scanner. A device already holding a waiting
// vouch for a group saves no second one.
import { parseVouchFragment, receiveVouch, type ScanOutcome } from './phone';
import { waitingVouches } from './tokenStore';

export type ScanResult = ScanOutcome | 'alreadyVouched';

export type ParsedVouch = NonNullable<ReturnType<typeof parseVouchFragment>>;

export async function scanVouch(parsed: ParsedVouch): Promise<ScanResult> {
  if ((await waitingVouches(parsed.initiativeId)).length > 0) return 'alreadyVouched';
  return receiveVouch(parsed.initiativeId, parsed.code, parsed.epoch);
}

// Only a link to the app's /v page counts. Any other QR code, such as a flyer's join code, is ignored.
export function parseVouchLink(raw: string): ParsedVouch | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.pathname !== '/v') return null;
  return parseVouchFragment(url.hash);
}
