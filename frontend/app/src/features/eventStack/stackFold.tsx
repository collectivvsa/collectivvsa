// Whether a card in the dashboard's event stack is drawn folded, for the card itself and for a theme's frame.
import { createContext, useContext, type ReactNode } from 'react';

export const ItemContext = createContext<{ folded: boolean } | null>(null);

export function useStackFold(): { folded: boolean } | null {
  return useContext(ItemContext);
}

export function StackFoldShown({ folded, children }: { folded: boolean; children: ReactNode }) {
  return <ItemContext.Provider value={{ folded }}>{children}</ItemContext.Provider>;
}
