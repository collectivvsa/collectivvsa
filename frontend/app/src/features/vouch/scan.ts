import { parseVouchFragment, receiveVouch, type ScanOutcome } from './phone';
import { waitingVouches } from './tokenStore';

export type ScanResult = ScanOutcome | 'alreadyVouched';

export type ParsedVouch = NonNullable<ReturnType<typeof parseVouchFragment>>;

export async function scanVouch(parsed: ParsedVouch): Promise<ScanResult> {
  if ((await waitingVouches(parsed.initiativeId)).length > 0) return 'alreadyVouched';
  return receiveVouch(parsed.initiativeId, parsed.code, parsed.epoch);
}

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
