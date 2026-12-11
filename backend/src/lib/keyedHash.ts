// HMAC-SHA-256 with the key's two padded states computed once and copied for each message: the same bytes
// as an ordinary HMAC, made many times faster where one is made for every member of a group.
import { createHash, type Hash } from 'node:crypto';

const PADS_KEPT = 256;
const PADS_FOR_MS = 10 * 60 * 1000;
const pads = new Map<string, { inner: Hash; outer: Hash; at: number }>();

function padsFor(key: Buffer): { inner: Hash; outer: Hash } {
  const id = key.toString('base64');
  const now = Date.now();
  const kept = pads.get(id);
  if (kept && now - kept.at < PADS_FOR_MS) return kept;
  const block = Buffer.alloc(64);
  (key.length > 64 ? createHash('sha256').update(key).digest() : key).copy(block);
  const made = {
    inner: createHash('sha256').update(Buffer.from(block.map((b) => b ^ 0x36))),
    outer: createHash('sha256').update(Buffer.from(block.map((b) => b ^ 0x5c))),
    at: now,
  };
  pads.delete(id);
  if (pads.size >= PADS_KEPT) pads.delete(pads.keys().next().value!);
  pads.set(id, made);
  return made;
}

export function hmacSha256Hex(key: Buffer, message: string): string {
  const { inner, outer } = padsFor(key);
  return outer.copy().update(inner.copy().update(message).digest()).digest('hex');
}
