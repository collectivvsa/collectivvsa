// Hands the anchored chat's menu button to the search panel, so the two share one row on screen. Visual
// only.
import { createContext, type ReactNode } from 'react';

export const AnchoredSearchRow = createContext<ReactNode | null>(null);
