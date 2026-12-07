import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const PanelActiveContext = createContext(true);

export function PanelActive({ active, children }: { active: boolean; children: ReactNode }) {
  return <PanelActiveContext.Provider value={active}>{children}</PanelActiveContext.Provider>;
}

export function useOpenMarker(readAt: string, ready: boolean): string | null {
  const active = useContext(PanelActiveContext);
  const live = useRef(readAt);
  live.current = readAt;

  const [openMarker, setOpenMarker] = useState<string | null>(ready ? readAt : null);
  const wasActive = useRef(active);
  useEffect(() => {
    setOpenMarker((prev) => (prev === null && ready ? live.current : prev));
  }, [ready]);
  useEffect(() => {
    if (active && !wasActive.current && ready) setOpenMarker(live.current);
    wasActive.current = active;
  }, [active, ready]);

  return openMarker;
}
