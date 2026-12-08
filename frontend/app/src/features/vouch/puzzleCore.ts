// The join puzzle's work: find a nonce so that SHA-256 of the salt and the nonce begins with the asked
// number of zero bits. Shared by the background worker and the page, so both count the same thing as
// solved.

export interface PuzzleInput {
  salt: string;
  difficulty: number;
}

export function leadingZeroBits(digest: ArrayBuffer): number {
  const bytes = new Uint8Array(digest);
  let bits = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

const BATCH = 256;

export async function findNonce(input: PuzzleInput, subtle: SubtleCrypto = crypto.subtle): Promise<string> {
  const enc = new TextEncoder();
  for (let start = 0; ; start += BATCH) {
    const nonces = Array.from({ length: BATCH }, (_, i) => (start + i).toString(36));
    const digests = await Promise.all(nonces.map((n) => subtle.digest('SHA-256', enc.encode(`${input.salt}:${n}`))));
    for (let i = 0; i < BATCH; i++) {
      if (leadingZeroBits(digests[i]!) >= input.difficulty) return nonces[i]!;
    }
  }
}
