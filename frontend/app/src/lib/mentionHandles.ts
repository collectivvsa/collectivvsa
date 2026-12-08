// Finds the @names in a message sealed in the browser, by the same rule the server uses for plain text, so
// the app sends the server only the names it would have found itself.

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
