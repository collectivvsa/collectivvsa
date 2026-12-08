// Pads text before it is sealed: the words, one marker byte, then zeros up to a size set by the field, so
// the sealed size does not give the exact length of the words.

export const PAD_MARKER = 0x80;

export function padded(bytes: Uint8Array, target: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.max(target, bytes.length) + 1);
  out.set(bytes, 0);
  out[bytes.length] = PAD_MARKER;
  return out;
}

export function unpadded(region: Uint8Array): Uint8Array | null {
  let end = region.length - 1;
  while (end >= 0 && region[end] === 0) end -= 1;
  return end >= 0 && region[end] === PAD_MARKER ? region.subarray(0, end) : null;
}

// For long fields: a power-of-two size that holds the words, never past the field's limit.
export function bucketFor(length: number, smallest: number, cap: number): number {
  let size = smallest;
  while (size < length) size *= 2;
  return Math.max(length, Math.min(size, cap));
}
