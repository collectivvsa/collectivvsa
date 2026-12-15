// After a lead schedules a strike or a meeting, starts a structure test or posts a poll, the chat goes to
// that post and marks it, the way it goes to an ended event's record. A message the writer sends is marked
// where it is, the chat moving only as far as it takes to show it.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Post } from '../../api/types';
import { announcementKind, type EventKind } from './announcementLinks';
import { showOwnPost } from './threadView';
import type { Seek } from './useSeekPost';

export const LANDING_WAIT_MS = 8000;

type Target = Pick<Post, 'id' | 'createdAt'>;
type Landing = { kind: EventKind | null; post: Target | null; nonce: number; near: boolean };

export function newAnnouncement(posts: readonly Post[], kind: EventKind, before: ReadonlySet<string> | null): Post | null {
  if (!before) return null;
  let newest: Post | null = null;
  for (const post of posts) {
    if (announcementKind(post) !== kind) continue;
    if (!newest || Date.parse(post.createdAt) > Date.parse(newest.createdAt)) newest = post;
  }
  return newest && !before.has(newest.id) ? newest : null;
}

export function useAnnouncementLanding({
  posts,
  seek,
  onMissed,
}: {
  posts: readonly Post[];
  seek: Seek;
  onMissed?: () => void;
}): {
  arm: () => void;
  land: (kind: EventKind | null, post?: Target | null, near?: boolean) => void;
} {
  const latest = useRef(posts);
  latest.current = posts;
  const missed = useRef(onMissed);
  missed.current = onMissed;
  const before = useRef<ReadonlySet<string> | null>(null);
  const counter = useRef(0);
  const [landing, setLanding] = useState<Landing | null>(null);

  const arm = useCallback(() => {
    before.current = new Set(latest.current.filter((post) => announcementKind(post) !== null).map((post) => post.id));
  }, []);
  const land = useCallback((kind: EventKind | null, post: Target | null = null, near = false) => {
    if (kind === null && post === null) return;
    counter.current += 1;
    setLanding({ kind, post, nonce: counter.current, near });
  }, []);

  useEffect(() => {
    if (!landing) return;
    const target = landing.post
      ? (posts.find((post) => post.id === landing.post!.id) ?? null)
      : landing.kind
        ? newAnnouncement(posts, landing.kind, before.current)
        : null;
    if (!target) return;
    setLanding(null);
    if (landing.near && showOwnPost(target.id)) return;
    seek({ id: target.id, createdAt: target.createdAt });
  }, [landing, posts, seek]);

  useEffect(() => {
    if (!landing) return;
    const timer = window.setTimeout(() => {
      setLanding(null);
      missed.current?.();
    }, LANDING_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [landing]);

  return { arm, land };
}
