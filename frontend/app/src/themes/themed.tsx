// Draws one piece of the app's artwork in whichever theme is showing.
import type { ComponentProps, ComponentType } from 'react';
import type { ThemeArt } from './art';
import { useActiveTheme } from './store';

type SlotProps<K extends keyof ThemeArt> = ComponentProps<ThemeArt[K]>;

export function themed<K extends keyof ThemeArt>(slot: K): ComponentType<SlotProps<K>> {
  function Themed(props: SlotProps<K>) {
    const Art = useActiveTheme().art[slot] as ComponentType<object>;
    return <Art {...(props as object)} />;
  }
  Themed.displayName = slot;
  return Themed;
}
