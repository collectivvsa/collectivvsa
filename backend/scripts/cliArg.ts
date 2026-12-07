export function argFrom(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = argv.map((a) => a.trim()).find((a) => a.startsWith(prefix));
  return hit === undefined ? undefined : hit.slice(prefix.length).trim();
}

export function arg(name: string): string | undefined {
  return argFrom(process.argv, name);
}

export function hasFlag(name: string): boolean {
  return process.argv.some((a) => a.trim() === `--${name}`);
}
