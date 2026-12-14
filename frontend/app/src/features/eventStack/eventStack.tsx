// Folds the cards at the top of a dashboard into a stack, each showing its heading and status. A card that
// needs action now stays open. Which card is open is held in memory only, so every visit starts folded.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EventStackItemFrame } from './EventStackItemFrame';
import { useFoldWhenAway } from './useFoldWhenAway';

interface Registered {
  id: string;
  urgent: boolean;
  el: HTMLElement | null;
}

interface StackApi {
  register: (item: Registered) => () => void;
  folded: (id: string) => boolean;
  afterFolded: (id: string) => boolean;
  beforeFolded: (id: string) => boolean;
  positionOf: (id: string) => number;
  open: (id: string) => void;
}

const StackContext = createContext<StackApi | null>(null);
const LINK = 'bg-transparent border-none px-0 text-[13px] font-semibold text-muted underline underline-offset-2 hover:text-text cursor-pointer';
const ItemContext = createContext<{ folded: boolean } | null>(null);

export function useStackFold(): { folded: boolean } | null {
  return useContext(ItemContext);
}

function inPageOrder(items: readonly Registered[]): Registered[] {
  return [...items].sort((a, b) => {
    if (!a.el || !b.el) return 0;
    return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
}

export function EventStack({
  children,
  reveal = null,
  onPresent,
}: {
  children: ReactNode;
  reveal?: { id: string; nonce: number } | null;
  onPresent?: (ids: ReadonlySet<string>) => void;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Registered[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const register = useCallback((item: Registered) => {
    setItems((now) => inPageOrder([...now.filter((other) => other.id !== item.id), item]));
    return () => setItems((now) => now.filter((other) => other.id !== item.id));
  }, []);

  const folding = items.length >= 2;
  const urgent = useMemo(() => new Set(items.filter((item) => item.urgent).map((item) => item.id)), [items]);
  const [lastUrgent, setLastUrgent] = useState(urgent);
  if (lastUrgent !== urgent) {
    setLastUrgent(urgent);
    const settled = [...lastUrgent].find((id) => !urgent.has(id) && items.some((item) => item.id === id));
    if (settled && !showAll && (openId === null || openId === settled)) setOpenId(settled);
  }
  const [servedReveal, setServedReveal] = useState(reveal?.nonce ?? null);
  const [goTo, setGoTo] = useState<{ id: string; nonce: number } | null>(null);
  if (reveal && reveal.nonce !== servedReveal) {
    setServedReveal(reveal.nonce);
    if (!showAll && !urgent.has(reveal.id)) setOpenId(reveal.id);
    setGoTo(reveal);
  }
  useEffect(() => {
    if (!goTo) return;
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      const card = Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-stack-item]') ?? []).find(
        (node) => node.dataset.stackItem === goTo.id,
      );
      try {
        card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(land));
    const timer = window.setTimeout(land, 150);
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [goTo]);
  useEffect(() => {
    onPresent?.(new Set(items.map((item) => item.id)));
  }, [items, onPresent]);
  const isFolded = useCallback(
    (id: string) => folding && !showAll && openId !== id && !urgent.has(id),
    [folding, showAll, openId, urgent],
  );
  const anyOpened = showAll || (openId !== null && !urgent.has(openId) && items.some((item) => item.id === openId));
  const anyFolded = items.some((item) => isFolded(item.id));
  const foldAll = useCallback(() => {
    setShowAll(false);
    setOpenId(null);
  }, []);
  useFoldWhenAway(ref, folding && anyOpened, foldAll);

  const api = useMemo<StackApi>(() => {
    const ids = items.map((item) => item.id);
    return {
      register,
      folded: isFolded,
      afterFolded: (id) => {
        const at = ids.indexOf(id);
        return at > 0 && isFolded(ids[at - 1]!);
      },
      beforeFolded: (id) => {
        const at = ids.indexOf(id);
        return at >= 0 && at < ids.length - 1 && isFolded(ids[at + 1]!);
      },
      positionOf: (id) => Math.max(0, ids.indexOf(id)),
      open: (id) => {
        setShowAll(false);
        setOpenId(id);
      },
    };
  }, [items, register, isFolded]);

  return (
    <StackContext.Provider value={api}>
      <div ref={ref} data-testid="event-stack" data-folding={folding ? 'true' : undefined}>
        {folding && (anyFolded || anyOpened) && (
          <div className="mb-2 flex justify-end gap-4">
            {anyFolded && (
              <button type="button" data-testid="event-stack-show-all" onClick={() => setShowAll(true)} className={LINK}>
                {t('eventStack.showAll')}
              </button>
            )}
            {anyOpened && (
              <button type="button" data-testid="event-stack-fold-all" onClick={foldAll} className={LINK}>
                {t('eventStack.foldAll')}
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </StackContext.Provider>
  );
}

export function StackItem({ id, urgent = false, children }: { id: string; urgent?: boolean; children: ReactNode }) {
  const stack = useContext(StackContext);
  const ref = useRef<HTMLDivElement>(null);
  const register = stack?.register;
  useLayoutEffect(() => register?.({ id, urgent, el: ref.current }), [register, id, urgent]);
  if (!stack) return <>{children}</>;
  const folded = stack.folded(id);
  return (
    <div ref={ref} data-stack-item={id} data-folded={folded ? 'true' : undefined} className="scroll-mt-4">
      <ItemContext.Provider value={{ folded }}>
        <EventStackItemFrame folded={folded} afterFolded={stack.afterFolded(id)} beforeFolded={stack.beforeFolded(id)} position={stack.positionOf(id)} onOpen={() => stack.open(id)}>
          {children}
        </EventStackItemFrame>
      </ItemContext.Provider>
    </div>
  );
}
