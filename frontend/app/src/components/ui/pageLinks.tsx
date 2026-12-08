// Turns the named words of a sentence into a link to another page of the app.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { withGlossary } from './KeyTerm';

export interface PageLink {
  label: string;
  to: string;
}

export function withPageLinks(text: string, links: readonly PageLink[]): ReactNode {
  const hit = links
    .map((link) => ({ ...link, at: link.label ? text.indexOf(link.label) : -1 }))
    .filter((link) => link.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  if (!hit) return withGlossary(text);
  return (
    <>
      {withGlossary(text.slice(0, hit.at))}
      <Link to={hit.to} className="text-teal underline underline-offset-2">
        {hit.label}
      </Link>
      {withPageLinks(text.slice(hit.at + hit.label.length), links)}
    </>
  );
}
