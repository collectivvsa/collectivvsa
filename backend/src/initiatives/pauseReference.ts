// The reference on the banner members see while posting in a group is paused. A pause made on a report
// case shows that case's reference. Any other pause, a legal hold included, shows a reference derived
// from the group's content key, so the banner looks the same either way.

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

// Returns null while posting is not paused. The derived reference is HKDF-SHA-256 of the content key under
// a fixed label, shaped like a case reference. It is not stored, and it cannot be derived again once the
// group's keys are destroyed.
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
