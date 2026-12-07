export function withoutOurFlags<T extends object>(wire: T, flags: readonly string[]): T {
  const copy: Record<string, unknown> = { ...(wire as Record<string, unknown>) };
  for (const flag of flags) delete copy[flag];
  return copy as T;
}
