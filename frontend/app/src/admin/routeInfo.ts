// Picks the description shown for a row of the operator console's responses-by-route table. The key is
// made from the row's method and route pattern.
export function routeInfoSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function routeInfoKey(label: string, exists: (slug: string) => boolean): string {
  if (label === 'unknown') return 'unknown';
  const space = label.indexOf(' ');
  const method = space === -1 ? '' : label.slice(0, space);
  const path = label.slice(space + 1);
  if (method === 'OPTIONS') return 'preflight';
  const slug = routeInfoSlug(method === 'HEAD' ? `GET ${path}` : label);
  return exists(slug) ? slug : 'missing';
}
