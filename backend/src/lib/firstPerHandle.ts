export function firstPerHandle<T extends { handle: string }>(copies: ReadonlyArray<T>): T[] {
  const seen = new Set<string>();
  return copies.filter((c) => {
    if (seen.has(c.handle)) return false;
    seen.add(c.handle);
    return true;
  });
}
