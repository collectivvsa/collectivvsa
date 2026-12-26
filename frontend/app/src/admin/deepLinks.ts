// Links to views of the console (a report case, a cluster of reports, a support thread, or a member's
// conversation with labor organizers), for pasting into its chats. They carry only the console's opaque
// references, never a group, post or member ID, and each opens only for the side the server lets read it.

export type AdminTabKey = 'overview' | 'support' | 'reports' | 'broadcast' | 'chat';

export interface AdminDeepLink {
  tab: 'reports' | 'support' | 'conversations';
  ref?: string;
  cluster?: 'author' | 'initiative' | 'organizer';
  authorRef?: string;
  initiativeRef?: string;
  handle?: string;
}

export function deepLinkParams(link: AdminDeepLink): URLSearchParams {
  const p = new URLSearchParams();
  p.set('tab', link.tab);
  if (link.ref) p.set('ref', link.ref);
  if (link.cluster) p.set('cluster', link.cluster);
  if (link.authorRef) p.set('authorRef', link.authorRef);
  if (link.initiativeRef) p.set('initiativeRef', link.initiativeRef);
  if (link.handle) p.set('handle', link.handle);
  return p;
}

export function deepLinkUrl(link: AdminDeepLink): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${window.location.origin}${base}admin?${deepLinkParams(link).toString()}`;
}

export const reportTicketLink = (ref: string): AdminDeepLink => ({ tab: 'reports', ref });
export const authorClusterLink = (authorRef: string): AdminDeepLink => ({ tab: 'reports', cluster: 'author', authorRef });
export const initiativeClusterLink = (initiativeRef: string): AdminDeepLink => ({
  tab: 'reports',
  cluster: 'initiative',
  initiativeRef,
});
export const organizerClusterLink = (initiativeRef: string): AdminDeepLink => ({
  tab: 'reports',
  cluster: 'organizer',
  initiativeRef,
});
export const supportConversationLink = (handle: string): AdminDeepLink => ({ tab: 'support', handle });
export const memberConversationLink = (handle: string): AdminDeepLink => ({ tab: 'conversations', handle });

export const opensFor = (link: AdminDeepLink, viewer: 'operator' | 'professional'): boolean =>
  (link.tab === 'conversations') === (viewer === 'professional');

export const DEEP_LINK_RE = /(?:https?:\/\/[^\s/]+)?\/admin\?[^\s]+/g;

export function parseDeepLink(raw: string): AdminDeepLink | null {
  const q = raw.indexOf('?');
  if (q < 0) return null;
  const query = raw.slice(q + 1).replace(/[).,;]+$/, '');
  const params = new URLSearchParams(query);
  const tab = params.get('tab');
  if (tab === 'support' || tab === 'conversations') {
    const handle = params.get('handle');
    return handle ? { tab, handle } : null;
  }
  if (tab === 'reports') {
    const cluster = params.get('cluster');
    const ref = params.get('ref') ?? undefined;
    if (cluster === 'author') {
      const authorRef = params.get('authorRef');
      return authorRef ? { tab: 'reports', cluster: 'author', authorRef, ref } : null;
    }
    if (cluster === 'initiative' || cluster === 'organizer') {
      const initiativeRef = params.get('initiativeRef');
      return initiativeRef ? { tab: 'reports', cluster, initiativeRef, ref } : null;
    }
    return ref ? { tab: 'reports', ref } : null;
  }
  return null;
}

const REF_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Finds a report case reference in pasted text: from a console link if there is one, otherwise the first
// UUID in the text. A link to anything but a single case gives none.
export function extractReportRef(raw: string): string | null {
  for (const match of raw.match(DEEP_LINK_RE) ?? []) {
    const link = parseDeepLink(match);
    if (link) return link.tab === 'reports' && link.ref ? link.ref.toLowerCase() : null;
  }
  const bare = raw.match(REF_IN_TEXT);
  return bare ? bare[0].toLowerCase() : null;
}

export function deepLinkLabelKey(link: AdminDeepLink): 'support' | 'member' | 'ticket' | 'author' | 'initiative' | 'organizer' {
  if (link.tab === 'support') return 'support';
  if (link.tab === 'conversations') return 'member';
  if (link.cluster) return link.cluster;
  return 'ticket';
}
