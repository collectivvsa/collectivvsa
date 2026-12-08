// When an app sends several key copies for the same handle, keeps only the first, so which copy is stored
// never depends on how the database runs the query.
export function firstPerHandle<T extends { handle: string }>(copies: ReadonlyArray<T>): T[] {
  const seen = new Set<string>();
  return copies.filter((c) => {
    if (seen.has(c.handle)) return false;
    seen.add(c.handle);
    return true;
  });
}
