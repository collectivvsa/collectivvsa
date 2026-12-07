const KEPT = 3;

let held: { initiativeId: string; subjectId: string; names: string[] } | null = null;
const listeners = new Set<() => void>();

export function subscribeTypedName(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function holdTypedName(initiativeId: string, subjectId: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const same = held !== null && held.initiativeId === initiativeId && held.subjectId === subjectId;
  if (same && held!.names[0] === trimmed) return;
  const before = same ? held!.names.filter((n) => n !== trimmed) : [];
  held = { initiativeId, subjectId, names: [trimmed, ...before].slice(0, KEPT) };
  for (const l of listeners) l();
}

export function typedNames(initiativeId: string, subjectId: string): readonly string[] {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.names : [];
}

export function forgetTypedName(): void {
  if (!held) return;
  held = null;
  for (const l of listeners) l();
}
