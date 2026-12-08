// Anchor mode: one chat at a time fills the screen while the page behind it stops scrolling. It holds
// across a move between chats and is dropped on any other tab.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type AnchorGeometry = {
  height: number;
  navTop: number;
};

type AnchorState = {
  anchored: boolean;
  setAnchored: (next: boolean) => void;
  everAnchored: boolean;
  anchorTaught: boolean;
  dismissAnchorHint: () => void;
  navRevealed: boolean;
  setNavRevealed: (next: boolean) => void;
  composerOpen: boolean;
  setComposerOpen: (next: boolean) => void;
  sheetHeight: number;
  reportSheetHeight: (next: number) => void;
  revealPostId: string | null;
  revealPost: (postId: string | null) => void;
  geometry: AnchorGeometry | null;
  navHeight: number;
  reportNavHeight: (next: number) => void;
  correctPark: () => void;
  reportGeometry: (next: AnchorGeometry) => void;
};

const AnchorContext = createContext<AnchorState | null>(null);

// Two flags in this browser's local storage: that the anchor was used, and that its hint was put away.
// They name no one and no group, are never sent, and every session change removes them.
export const ANCHOR_USED_KEY = 'collectivvsa-anchor-used';
export const ANCHOR_HINT_KEY = 'collectivvsa-anchor-hint-dismissed';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
  }
}

export function AnchorProvider({ children }: { children: ReactNode }) {
  const [anchored, setAnchoredState] = useState(false);
  const [everAnchored, setEverAnchored] = useState(() => readFlag(ANCHOR_USED_KEY));
  const [hintDismissed, setHintDismissed] = useState(() => readFlag(ANCHOR_HINT_KEY));
  const dismissAnchorHint = useCallback(() => {
    setHintDismissed(true);
    writeFlag(ANCHOR_HINT_KEY);
  }, []);
  const [navRevealed, setNavRevealed] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  const [revealPostId, setRevealPostId] = useState<string | null>(null);
  const reportSheetHeight = useCallback((next: number) => {
    setSheetHeight((current) => (Math.abs(current - next) < 1 ? current : next));
  }, []);
  const revealPost = useCallback((postId: string | null) => {
    setRevealPostId(postId);
  }, []);
  const [geometry, setGeometry] = useState<AnchorGeometry | null>(null);
  const reportedRef = useRef<AnchorGeometry | null>(null);
  const anchoredRef = useRef(false);
  anchoredRef.current = anchored;
  const appliedRef = useRef(0);

  const correctPark = useCallback(() => {
    if (!anchoredRef.current) return;
    const menu = [...document.querySelectorAll('[role="tablist"]')].find(
      (el) => !el.closest('.anchored-chat') && el.getBoundingClientRect().height > 0,
    );
    if (!menu) return;
    const drift = menu.getBoundingClientRect().top;
    if (Math.abs(drift) < 1) return;
    appliedRef.current = Math.max(0, Math.round(appliedRef.current + drift));
    document.body.style.top = `-${appliedRef.current}px`;
  }, []);

  const reportGeometry = useCallback((next: AnchorGeometry) => {
    reportedRef.current = next;
    if (!anchoredRef.current) return;
    setGeometry((current) =>
      current && current.height === next.height && current.navTop === next.navTop ? current : next,
    );
  }, []);
  const [navHeight, setNavHeight] = useState(0);
  const reportNavHeight = useCallback((next: number) => {
    setNavHeight((current) => (current === next ? current : next));
  }, []);

  const setAnchored = useCallback((next: boolean) => {
    setAnchoredState(next);
    setGeometry(next ? reportedRef.current : null);
    if (!next) {
      setNavRevealed(false);
      setComposerOpen(false);
      return;
    }
    setEverAnchored(true);
    writeFlag(ANCHOR_USED_KEY);
  }, []);

  useLayoutEffect(() => {
    if (!anchored) return;
    const body = document.body;
    const parkAt = geometry?.navTop ?? 0;
    const gutter = window.innerWidth - document.documentElement.clientWidth;
    const before = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      width: body.style.width,
      paddingRight: body.style.paddingRight,
      overscroll: body.style.overscrollBehavior,
      touchAction: body.style.touchAction,
    };
    body.style.position = 'fixed';
    body.style.top = `-${parkAt}px`;
    body.style.left = '0';
    body.style.width = '100%';
    if (gutter > 0) body.style.paddingRight = `${gutter}px`;
    body.style.overscrollBehavior = 'none';
    body.style.touchAction = 'pinch-zoom';

    appliedRef.current = parkAt;
    correctPark();
    return () => {
      body.style.position = before.position;
      body.style.top = before.top;
      body.style.left = before.left;
      body.style.width = before.width;
      body.style.paddingRight = before.paddingRight;
      body.style.overscrollBehavior = before.overscroll;
      body.style.touchAction = before.touchAction;
      if (document.documentElement.scrollHeight > window.innerHeight) window.scrollTo(0, appliedRef.current);
    };
  }, [anchored, geometry, correctPark]);

  const value = useMemo(
    () => ({
      anchored,
      setAnchored,
      everAnchored,
      anchorTaught: everAnchored || hintDismissed,
      dismissAnchorHint,
      navRevealed,
      setNavRevealed,
      composerOpen,
      setComposerOpen,
      sheetHeight,
      reportSheetHeight,
      revealPostId,
      revealPost,
      geometry,
      reportGeometry,
      navHeight,
      reportNavHeight,
      correctPark,
    }),
    [
      anchored,
      setAnchored,
      everAnchored,
      hintDismissed,
      dismissAnchorHint,
      navRevealed,
      composerOpen,
      sheetHeight,
      reportSheetHeight,
      revealPostId,
      revealPost,
      geometry,
      reportGeometry,
      navHeight,
      reportNavHeight,
      correctPark,
    ],
  );
  return <AnchorContext.Provider value={value}>{children}</AnchorContext.Provider>;
}

export function useAnchor(): AnchorState {
  return (
    useContext(AnchorContext) ?? {
      anchored: false,
      setAnchored: () => {},
      everAnchored: true,
      anchorTaught: true,
      dismissAnchorHint: () => {},
      navRevealed: false,
      setNavRevealed: () => {},
      composerOpen: false,
      setComposerOpen: () => {},
      sheetHeight: 0,
      reportSheetHeight: () => {},
      revealPostId: null,
      revealPost: () => {},
      geometry: null,
      reportGeometry: () => {},
      navHeight: 0,
      reportNavHeight: () => {},
      correctPark: () => {},
    }
  );
}

export function useAnchorReset(isChatTab: boolean): void {
  const { anchored, setAnchored } = useAnchor();
  useEffect(() => {
    if (!isChatTab && anchored) setAnchored(false);
  }, [isChatTab, anchored, setAnchored]);
}
