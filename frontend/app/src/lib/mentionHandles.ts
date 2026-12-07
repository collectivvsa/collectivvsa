export const MENTION_RE = /(?:^|[^\w@.-])@([a-zA-Z0-9_.-]{3,32})(?![\w.-])/g;

export function extractMentionHandles(...texts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(MENTION_RE)) {
      const handle = m[1];
      if (handle) found.add(handle.toLowerCase());
    }
  }
  return [...found];
}
