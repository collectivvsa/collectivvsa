export const PAUSE_REFERENCE_INFO = 'collectivvsa-pause-reference-v1';

export interface PauseReferenceKeys {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

export function formatAsUuid(bytes: Buffer): string {
  if (bytes.length < 16) throw new Error('formatAsUuid needs 16 bytes');
  const b = Buffer.from(bytes.subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export async function pauseReference(
  state: { frozen: boolean; legalHold: boolean; frozenRef: string | null; contentDekRef: string },
  km: PauseReferenceKeys,
): Promise<string | null> {
  if (!state.frozen && !state.legalHold) return null;
  if (state.frozen && state.frozenRef) return state.frozenRef;
  try {
    return formatAsUuid(await km.deriveDekSubkey(state.contentDekRef, PAUSE_REFERENCE_INFO));
  } catch {
    return null;
  }
}
