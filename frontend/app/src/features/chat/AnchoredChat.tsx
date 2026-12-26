// The frame every chat is drawn in: the general feed, the organizers' room and the Contact tab. Anchored, the
// chat fills the screen and the page behind it is held still. Visual only.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnchoredSearchRow } from './anchoredSearchRow';
import { BookmarkLabelsHidden } from '../feed/bookmarkLabels';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useAnchor } from './anchorMode';
import { AnchorHint } from './AnchorHint';

export function AnchoredChat({
  id,
  className,
  notice,
  search,
  bookmarks,
  log,
  composer,
}: {
  id?: string;
  className?: string;
  notice?: ReactNode;
  search: ReactNode;
  bookmarks?: ReactNode;
  log: ReactNode;
  composer?: ReactNode;
}) {
  const { t } = useTranslation();
  const { anchored, setAnchored, navRevealed, setNavRevealed, composerOpen, setComposerOpen, sheetHeight, reportSheetHeight, geometry, reportGeometry, navHeight, reportNavHeight, correctPark } =
    useAnchor();
  const holderRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const [visible, setVisible] = useState(true);
  const anchoredRef = useRef(false);
  anchoredRef.current = anchored;
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;

  useEffect(() => {
    const el = holderRef.current;
    if (!el) return;
    const read = () => {
      const rects = el.getClientRects();
      setVisible(rects.length > 0);
      if (!rects.length) return;

      const bands = [...document.querySelectorAll('[role="tablist"]')]
        .filter((el2) => !el2.closest('.anchored-chat'))
        .map((el2) => el2.getBoundingClientRect())
        .filter((box) => box.height > 0);
      if (bands.length) {
        reportNavHeight(Math.max(0, Math.floor(Math.max(...bands.map((b) => b.bottom)) - Math.min(...bands.map((b) => b.top)))));
      }

      const offset = anchoredRef.current ? (geometryRef.current?.navTop ?? 0) : window.scrollY;
      const r = el.getBoundingClientRect();
      reportGeometry({
        height: anchoredRef.current ? (geometryRef.current?.height ?? Math.round(r.height)) : Math.round(r.height),
        navTop: bands.length ? Math.max(0, Math.ceil(Math.min(...bands.map((b) => b.top)) + offset)) : 0,
      });
    };
    let frame = 0;
    const timers: number[] = [];
    const settle = () => {
      read();
      correctPark();
    };
    const readSoon = () => {
      read();
      if (typeof requestAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(settle);
      }
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      for (const delay of [120, 400]) timers.push(window.setTimeout(settle, delay));
    };
    const onScroll = () => {
      if (!anchoredRef.current) read();
    };
    read();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    ro?.observe(el);
    window.addEventListener('resize', readSoon);
    window.addEventListener('orientationchange', readSoon);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro?.disconnect();
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      for (const t of timers) clearTimeout(t);
      window.removeEventListener('resize', readSoon);
      window.removeEventListener('orientationchange', readSoon);
      window.removeEventListener('scroll', onScroll);
    };
  }, [reportGeometry, reportNavHeight, correctPark]);

  const live = anchored && visible;

  useEffect(() => {
    if (!live) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (composerOpen) setComposerOpen(false);
      else setAnchored(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [live, composerOpen, setAnchored, setComposerOpen]);

  const menuToggle = live ? (
    <button
      type="button"
      onClick={() => setNavRevealed(!navRevealed)}
      aria-expanded={navRevealed}
      aria-label={t(navRevealed ? 'chat.anchor.hideMenu' : 'chat.anchor.showMenu')}
      className="mark-lift inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-1"
    >
      <Mark name={navRevealed ? 'chevronUp' : 'chevronDown'} className="h-5 w-auto" fill="var(--mark-quiet)" />
    </button>
  ) : null;
  const chevron = live && !search ? (
    <div className="flex justify-center">
      <button
        type="button"
        onClick={() => setNavRevealed(!navRevealed)}
        aria-expanded={navRevealed}
        aria-label={t(navRevealed ? 'chat.anchor.hideMenu' : 'chat.anchor.showMenu')}
        className="mark-lift inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-1"
      >
        <Mark name={navRevealed ? 'chevronUp' : 'chevronDown'} className="h-5 w-auto" fill="var(--mark-quiet)" />
      </button>
    </div>
  ) : null;

  const body = (
    <>
      {notice}
      {chevron}
      <AnchorHint />
      <AnchoredSearchRow.Provider value={menuToggle}>{search}</AnchoredSearchRow.Provider>
      <BookmarkLabelsHidden.Provider value={live && !navRevealed}>{bookmarks}</BookmarkLabelsHidden.Provider>
      <div className={live ? 'anchored-chat-log flex min-h-0 flex-1 flex-col' : undefined}>{log}</div>
      {!live && composer}
    </>
  );

  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!live || !composerOpen || !el) {
      reportSheetHeight(0);
      return;
    }
    const read = () => reportSheetHeight(el.getBoundingClientRect().height);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => {
      observer.disconnect();
      reportSheetHeight(0);
    };
  }, [live, composerOpen, reportSheetHeight]);

  if (!live) {
    return (
      <div id={id} ref={holderRef} className={className}>
        {body}
      </div>
    );
  }

  const panel = (
    <div
      className="anchored-chat fixed inset-x-0 z-40 overflow-hidden bg-bg transition-[top] duration-200 motion-reduce:transition-none"
      data-nav-top={geometry?.navTop}
      data-nav-height={navHeight}
      data-holder-height={geometry?.height}
      style={{ top: navRevealed ? navHeight : 0, bottom: 0 }}
    >
      <div className="relative flex h-full flex-col gap-4">
        {body}
        {composerOpen && composer && (
          <div
            ref={sheetRef}
            data-anchor-sheet=""
            data-sheet-height={sheetHeight}
            className="absolute inset-x-0 bottom-0 z-30 max-h-[80%] overflow-y-auto overscroll-contain pt-1"
          >
            <div className="mb-1 flex justify-end">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label={t('chat.anchor.closeComposer')}
                className="mark-lift inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-1"
              >
                <Mark name="chevronDown" className="h-5 w-auto" fill="var(--mark-quiet)" />
              </button>
            </div>
            {composer}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div id={id} ref={holderRef} className={className} style={{ height: geometry?.height }} aria-hidden />
      {createPortal(panel, document.body)}
    </>
  );
}
