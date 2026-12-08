// Takes the reader to a post anywhere in a chat. When it is not loaded, the posts around its time are
// fetched, or in the operator chat older pages, up to a limit.
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { jumpToPost, landOnPost } from './threadView';

const MAX_PAGES = 50;

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    setTimeout(done, 60);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(done, 0));
  });
}

export type SeekTarget = { id: string; createdAt: string };

export type Pager = {
  onLoadOlder?: () => void | Promise<void>;
  hasMore?: boolean;
  loadAround?: (target: SeekTarget) => Promise<void>;
  jump?: (id: string) => boolean;
};

export type Seek = (target: SeekTarget, onMissing?: () => void) => void;

export const SeekPostContext = createContext<Seek | null>(null);

export function useSeekPostContext(): Seek | null {
  return useContext(SeekPostContext);
}

export function useSeekPost(pager: Pager): {
  seek: Seek;
  seeking: string | null;
  missing: string | null;
} {
  const latest = useRef(pager);
  latest.current = pager;

  const [seeking, setSeeking] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const running = useRef(false);

  const seek = useCallback<Seek>((target, onMissing) => {
    setMissing(null);
    const tryJump = () => (latest.current.jump ?? jumpToPost)(target.id);
    if (tryJump()) return;
    if (running.current) return;
    running.current = true;
    setSeeking(target.id);

    void (async () => {
      try {
        const { loadAround } = latest.current;
        if (loadAround) {
          await loadAround(target);
          if (landOnPost(target.id)) return;
        } else {
          for (let page = 0; page < MAX_PAGES; page += 1) {
            const { onLoadOlder, hasMore } = latest.current;
            if (!onLoadOlder || hasMore === false) break;
            await onLoadOlder();
            await nextPaint();
            if (tryJump()) return;
          }
        }
        setMissing(target.id);
        onMissing?.();
      } finally {
        running.current = false;
        setSeeking(null);
      }
    })();
  }, []);

  return { seek, seeking, missing };
}
