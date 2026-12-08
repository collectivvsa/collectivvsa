// Puts a work email address in one standard form before it is fingerprinted: trimmed, lowercased, and with
// any "+tag" removed from the part before the @. Dots are kept, because some mail providers treat them as
// significant.
export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) {
    return trimmed;
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const plus = local.indexOf('+');
  const canonicalLocal = plus > 0 ? local.slice(0, plus) : local;
  return `${canonicalLocal}@${domain}`;
}
