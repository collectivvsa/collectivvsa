// In an automatic announcement of a strike, a meeting, a structure test or union pledges, the words that
// name its card open that card, or the Union tab for pledges. It sends and keeps nothing.
import { createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Post } from '../../api/types';
import { Linkify } from '../../components/Linkify';
import { postDisplayText, recogniseAnnouncement } from './automatedAnnouncement';

export type AnnouncementTarget = 'drive' | 'strike' | 'meeting' | 'test' | 'verified-strike' | 'verified-meeting' | 'verified-test';

export interface AnnouncementLinks {
  present: ReadonlySet<string>;
  show: (target: AnnouncementTarget) => void;
}

const AnnouncementLinksContext = createContext<AnnouncementLinks | null>(null);

export const AnnouncementLinksProvider = AnnouncementLinksContext.Provider;

export function useAnnouncementLinks(): AnnouncementLinks | null {
  return useContext(AnnouncementLinksContext);
}

export type EventKind = 'strike' | 'meeting' | 'test';
type Announced = { target: AnnouncementTarget; kind: EventKind | null };
type LinkablePost = Pick<Post, 'id' | 'createdAt' | 'automated' | 'content' | 'audience' | 'strikeEvent' | 'meetingEvent'> & {
  testEvent?: Post['testEvent'];
};

function announced(post: LinkablePost): Announced | null {
  if (!post.automated) return null;
  const match = recogniseAnnouncement(post.content ?? '');
  if (!match) return null;
  const verified = post.audience === 'verified';
  switch (match.key) {
    case 'unionDriveStarted':
      return verified ? null : { target: 'drive', kind: null };
    case 'strikeScheduled':
      return { target: verified ? 'verified-strike' : 'strike', kind: 'strike' };
    case 'meetingScheduled':
      return { target: verified ? 'verified-meeting' : 'meeting', kind: 'meeting' };
    case 'majorityTestStarted':
      return { target: verified ? 'verified-test' : 'test', kind: 'test' };
    default:
      return null;
  }
}

export function announcementKind(post: LinkablePost): EventKind | null {
  return announced(post)?.kind ?? null;
}

function recordKind(post: LinkablePost): EventKind | null {
  return post.strikeEvent ? 'strike' : post.meetingEvent ? 'meeting' : post.testEvent ? 'test' : null;
}

export function linkedAnnouncements(
  posts: readonly LinkablePost[],
  present: ReadonlySet<string>,
  reachesPresent: boolean,
): ReadonlyMap<string, AnnouncementTarget> {
  const linked = new Map<string, AnnouncementTarget>();
  const newest = new Map<AnnouncementTarget, { post: LinkablePost; kind: EventKind }>();
  for (const post of posts) {
    const a = announced(post);
    if (!a || !present.has(a.target)) continue;
    if (a.kind === null) {
      linked.set(post.id, a.target);
      continue;
    }
    if (!reachesPresent) continue;
    const held = newest.get(a.target);
    if (!held || post.createdAt > held.post.createdAt) newest.set(a.target, { post, kind: a.kind });
  }
  for (const [target, { post, kind }] of newest) {
    const verified = post.audience === 'verified';
    const endedSince = posts.some(
      (p) => recordKind(p) === kind && (p.audience === 'verified') === verified && p.createdAt > post.createdAt,
    );
    if (!endedSince) linked.set(post.id, target);
  }
  return linked;
}

function linkWords(target: AnnouncementTarget, t: TFunction): string {
  switch (target) {
    case 'drive':
      return t('feedAnnouncements.unionTabLink');
    case 'strike':
    case 'verified-strike':
      return t('feedAnnouncements.strikeCardLink');
    case 'meeting':
    case 'verified-meeting':
      return t('feedAnnouncements.meetingCardLink');
    case 'test':
    case 'verified-test':
      return t('feedAnnouncements.testCardLink');
  }
}

export function AnnouncementText({
  post,
  target,
  mentions,
}: {
  post: Parameters<typeof postDisplayText>[0];
  target: AnnouncementTarget | null;
  mentions?: string[];
}) {
  const { t } = useTranslation();
  const links = useAnnouncementLinks();
  const text = postDisplayText(post, t);
  const words = target ? linkWords(target, t) : '';
  const at = words ? text.indexOf(words) : -1;
  if (!links || !target || at < 0) return <Linkify text={text} mentions={mentions} />;
  return (
    <>
      {text.slice(0, at)}
      <button type="button" onClick={() => links.show(target)} className="text-teal underline cursor-pointer hover:opacity-80">
        {words}
      </button>
      {text.slice(at + words.length)}
    </>
  );
}
