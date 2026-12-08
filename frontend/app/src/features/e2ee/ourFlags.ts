// Removes, from objects that come from the server, the flags only this app may set on a text (such as
// whether it opened, or a history mark), so the server cannot set them.
export function withoutOurFlags<T extends object>(wire: T, flags: readonly string[]): T {
  const copy: Record<string, unknown> = { ...(wire as Record<string, unknown>) };
  for (const flag of flags) delete copy[flag];
  return copy as T;
}
