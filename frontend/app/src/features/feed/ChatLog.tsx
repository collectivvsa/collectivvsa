// The scrolling log every chat is shown in, which loads older or newer posts at its edges and reports the
// newest message that has actually been on screen.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';

const STICK_THRESHOLD_PX = 80;

const JUMP_THRESHOLD_PX = 120;

export const GLIDE_MS = 1500;
export const GLIDE_WAIT_MS = 800;

function travelToEnd(el: HTMLElement) {
  if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  else el.scrollTop = el.scrollHeight;
}

const LOAD_OLDER_THRESHOLD_PX = 120;
export const LOADING_LINE_DELAY_MS = 300;
const LOAD_NEWER_THRESHOLD_PX = 240;

export function ChatLog({
  scrollKey,
  isEmpty,
  emptyLabel,
  children,
  topNote,
  itemCount,
  hasMore = false,
  isLoadingOlder = false,
  onLoadOlder,
  hasNewer = false,
  isLoadingNewer = false,
  onLoadNewer,
  onJumpToNewest,
  scrollToBottomSignal,
  onSeen,
  initialScrollToSelector,
  bottomSlot,
}: {
  bottomSlot?: ReactNode;
  scrollKey: string | number;
  isEmpty: boolean;
  emptyLabel: string;
  children: ReactNode;
  topNote?: ReactNode;
  itemCount?: number;
  hasMore?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlder?: () => void;
  hasNewer?: boolean;
  isLoadingNewer?: boolean;
  onLoadNewer?: () => void;
  onJumpToNewest?: () => void | Promise<void>;
  scrollToBottomSignal?: number;
  onSeen?: (iso: string) => void;
  initialScrollToSelector?: string;
}) {
  const { t } = useTranslation();
  const [showLoadingOlder, setShowLoadingOlder] = useState(false);
  useEffect(() => {
    if (!isLoadingOlder) {
      setShowLoadingOlder(false);
      return;
    }
    const timer = setTimeout(() => setShowLoadingOlder(true), LOADING_LINE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isLoadingOlder]);
  const containerRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const didAnchor = useRef(false);
  const awaitingOlder = useRef(false);
  const [jump, setJump] = useState<null | 'bottom' | 'new'>(null);
  const jumpKind = useRef<null | 'bottom' | 'new'>(null);
  const prevScrollHeight = useRef(0);
  const prevScrollTop = useRef(0);
  const lastContentHeight = useRef(0);
  const lastPostSignal = useRef(scrollToBottomSignal);
  const glideUntil = useRef(0);
  const lastKey = useRef(scrollKey);
  const postArrived = useRef(false);
  const glidePending = useRef(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sizedAt, setSizedAt] = useState(0);
  const wasSized = useRef(false);
  const reportedSeen = useRef('');
  const pendingSeen = useRef('');

  // A row counts as seen once any of it is inside the log while the tab is visible. What was on screen
  // while the tab was hidden counts only when the tab is shown again.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onSeen || typeof IntersectionObserver === 'undefined') return;

    const advance = (iso: string) => {
      if (iso > pendingSeen.current) pendingSeen.current = iso;
      if (document.visibilityState !== 'visible') return;
      if (pendingSeen.current > reportedSeen.current) {
        reportedSeen.current = pendingSeen.current;
        onSeen(pendingSeen.current);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const at = (entry.target as HTMLElement).dataset.seenAt;
          if (at) advance(at);
        }
      },
      { root: el, threshold: 0.01 },
    );

    const observed = new WeakSet<Element>();
    const observeAll = () => {
      for (const row of el.querySelectorAll<HTMLElement>('[data-seen-at]')) {
        if (observed.has(row)) continue;
        observed.add(row);
        observer.observe(row);
      }
    };
    observeAll();
    const mutations = new MutationObserver(observeAll);
    mutations.observe(el, { childList: true, subtree: true });

    const onVisible = () => advance(pendingSeen.current);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onSeen]);

  function firstUnread(el: HTMLElement): HTMLElement | null {
    const marker = initialScrollToSelector ? el.querySelector<HTMLElement>(initialScrollToSelector) : null;
    if (!marker) return null;
    const rows = el.querySelectorAll<HTMLElement>('[data-seen-at]');
    const newest = rows[rows.length - 1]?.dataset.seenAt;
    if (newest && reportedSeen.current && newest <= reportedSeen.current) return null;
    return marker;
  }

  function unreadBelowFold(el: HTMLElement): HTMLElement | null {
    const marker = firstUnread(el);
    if (!marker) return null;
    return marker.getBoundingClientRect().top > el.getBoundingClientRect().bottom ? marker : null;
  }

  function handleScroll() {
    const el = containerRef.current;
    if (!el) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (Date.now() < glideUntil.current) {
      stickToBottom.current = true;
      return;
    }
    stickToBottom.current = fromBottom < STICK_THRESHOLD_PX;

    if (fromBottom <= JUMP_THRESHOLD_PX) {
      if (jumpKind.current !== null) {
        jumpKind.current = null;
        setJump(null);
      }
    } else if (jumpKind.current === null || initialScrollToSelector) {
      const kind = unreadBelowFold(el) ? 'new' : 'bottom';
      if (kind !== jumpKind.current) {
        jumpKind.current = kind;
        setJump(kind);
      }
    }

    if (onLoadNewer && hasNewer && !isLoadingNewer && fromBottom < LOAD_NEWER_THRESHOLD_PX) {
      onLoadNewer();
    }

    if (onLoadOlder && hasMore && !awaitingOlder.current && el.scrollTop < LOAD_OLDER_THRESHOLD_PX) {
      awaitingOlder.current = true;
      prevScrollHeight.current = el.scrollHeight;
      prevScrollTop.current = el.scrollTop;
      onLoadOlder();
    }
  }

  function jumpDown() {
    const el = containerRef.current;
    if (!el) return;
    if (hasNewer && onJumpToNewest && !unreadBelowFold(el)) {
      void Promise.resolve(onJumpToNewest()).then(() => {
        const back = containerRef.current;
        if (!back) return;
        back.scrollTop = back.scrollHeight;
      });
      jumpKind.current = null;
      setJump(null);
      return;
    }
    const target = unreadBelowFold(el);
    const top = target
      ? el.scrollTop + target.getBoundingClientRect().top - el.getBoundingClientRect().top - 12
      : el.scrollHeight;
    if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: 'smooth' });
    else el.scrollTop = top;
    jumpKind.current = null;
    setJump(null);
  }

  const startGlide = useCallback((el: HTMLElement) => {
    glideUntil.current = Date.now() + GLIDE_MS;
    stickToBottom.current = true;
    if (jumpKind.current !== null) {
      jumpKind.current = null;
      setJump(null);
    }
    travelToEnd(el);
    lastContentHeight.current = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const before = lastContentHeight.current;
    lastContentHeight.current = el.scrollHeight;
    const arrived = scrollKey !== lastKey.current;
    lastKey.current = scrollKey;
    if (scrollToBottomSignal !== undefined && scrollToBottomSignal !== lastPostSignal.current) {
      if (arrived) postArrived.current = true;
      return;
    }
    if (arrived && glidePending.current) {
      glidePending.current = false;
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
      startGlide(el);
      return;
    }
    if (!stickToBottom.current) return;
    if (initialScrollToSelector && !didAnchor.current) return;
    if (Date.now() < glideUntil.current) {
      travelToEnd(el);
      return;
    }
    const grew = el.scrollHeight - before;
    el.scrollTop = before > 0 && grew > el.clientHeight ? before : el.scrollHeight;
  }, [scrollKey, initialScrollToSelector, scrollToBottomSignal, startGlide]);

  useLayoutEffect(() => {
    if (didAnchor.current || !initialScrollToSelector) return;
    const el = containerRef.current;
    if (!el) return;
    if (el.clientHeight === 0) return;
    const target = el.querySelector<HTMLElement>(initialScrollToSelector);
    if (!target) return;
    didAnchor.current = true;
    const delta = target.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
    el.scrollTop += delta;
    lastContentHeight.current = el.scrollHeight;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX;
  }, [initialScrollToSelector, scrollKey, itemCount, sizedAt]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const sized = el.clientHeight > 0;
      if (sized === wasSized.current) return;
      wasSized.current = sized;
      if (sized && initialScrollToSelector && !didAnchor.current) setSizedAt((n) => n + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [initialScrollToSelector]);

  useLayoutEffect(() => {
    if (scrollToBottomSignal === undefined) return;
    if (scrollToBottomSignal === lastPostSignal.current) return;
    lastPostSignal.current = scrollToBottomSignal;
    const el = containerRef.current;
    if (!el) return;
    stickToBottom.current = true;
    if (jumpKind.current !== null) {
      jumpKind.current = null;
      setJump(null);
    }
    if (postArrived.current) {
      postArrived.current = false;
      startGlide(el);
      return;
    }
    glidePending.current = true;
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
    pendingTimer.current = setTimeout(() => {
      pendingTimer.current = null;
      if (!glidePending.current) return;
      glidePending.current = false;
      const box = containerRef.current;
      if (box) startGlide(box);
    }, GLIDE_WAIT_MS);
  }, [scrollToBottomSignal, startGlide]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const endGlide = () => {
      glideUntil.current = 0;
      if (glidePending.current) {
        glidePending.current = false;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX;
      }
    };
    const reaching = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
    for (const type of reaching) el.addEventListener(type, endGlide, { passive: true });
    return () => {
      for (const type of reaching) el.removeEventListener(type, endGlide);
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el) lastContentHeight.current = el.scrollHeight;
    if (!el || !awaitingOlder.current) return;
    const added = el.scrollHeight - prevScrollHeight.current;
    if (added > 0) {
      el.scrollTop = prevScrollTop.current + added;
      awaitingOlder.current = false;
    }
  }, [itemCount]);

  useEffect(() => {
    if (!isLoadingOlder) awaitingOlder.current = false;
  }, [isLoadingOlder]);

  return (
    <div className="relative rounded-md shadow-lg">
      {topNote && <div className="absolute left-2 right-2 top-2 z-20">{topNote}</div>}
      {jump && (
        <button
          type="button"
          onClick={jumpDown}
          aria-label={t(jump === 'new' ? 'feed.jumpToNew' : 'feed.jumpToLatest')}
          title={t(jump === 'new' ? 'feed.jumpToNew' : 'feed.jumpToLatest')}
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 flex h-8 w-8 items-center justify-center rounded-full border-2 border-border bg-surface shadow-[2px_2px_0_var(--color-border)] cursor-pointer transition-shadow hover:shadow-[3px_4px_0_var(--color-border)]"
        >
          <Mark name="chevronEndDown" className="h-3.5 w-auto" fill="var(--color-surface)" />
        </button>
      )}
      <div
        ref={containerRef}
        onScroll={handleScroll}
      className="chat-paper chat-paper-sheet flex flex-col overflow-y-auto overflow-x-hidden max-h-[80vh] rounded-md border-2 border-border bg-bg text-text py-4 pr-4 pl-4"
    >
      {isEmpty ? (
        <div className="text-muted text-sm m-auto py-10">{emptyLabel}</div>
      ) : (
        <div className="chat-log-notes mt-auto flex flex-col gap-5">
          {showLoadingOlder && (
            <div role="status" className="text-muted text-xs text-center !py-2">
              {t('feed.loadingOlder')}
            </div>
          )}
          {children}
        </div>
      )}
      {bottomSlot}
      </div>
    </div>
  );
}
