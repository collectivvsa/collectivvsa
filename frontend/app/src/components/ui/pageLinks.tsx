// Turns the named words of a sentence into a link to another page of the app, or to an outside address,
// which opens in a new tab.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { withGlossary } from './KeyTerm';

export type PageLink =
  | { label: string; to: string; href?: never }
  | { label: string; href: string; to?: never };

export function withPageLinks(text: string, links: readonly PageLink[]): ReactNode {
  const hit = links
    .map((link) => ({ ...link, at: link.label ? text.indexOf(link.label) : -1 }))
    .filter((link) => link.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  if (!hit) return withGlossary(text);
  return (
    <>
      {withGlossary(text.slice(0, hit.at))}
      {hit.href !== undefined ? (
        <a href={hit.href} target="_blank" rel="noopener noreferrer" className="text-teal underline underline-offset-2">
          {hit.label}
        </a>
      ) : (
        <Link to={hit.to} className="text-teal underline underline-offset-2">
          {hit.label}
        </Link>
      )}
      {withPageLinks(text.slice(hit.at + hit.label.length), links)}
    </>
  );
}
