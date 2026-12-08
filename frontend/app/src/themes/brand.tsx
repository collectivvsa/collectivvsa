// The logo. Printed pages carry the build's own logo whatever theme their maker wears, so a printout does
// not show which theme was chosen. The header shows the worn theme's wordmark.
import type { ComponentType } from 'react';
import { CARRIED_THEMES, DEFAULT_THEME } from './registry';
import { useActiveTheme } from './store';
import type { ThemeDefinition } from './types';
import type { Theme as Mode } from '../theme/theme';

export function printLogoOf(carried: readonly ThemeDefinition[], defaultTheme: ThemeDefinition): string | null {
  return [defaultTheme, ...carried].find((theme) => theme.printLogo)?.printLogo ?? null;
}

export const PRINT_LOGO = printLogoOf(CARRIED_THEMES, DEFAULT_THEME);

export function recolorLogo(svg: string, from: string, to: string): string {
  const swapped = svg.replace(new RegExp(from, 'gi'), to);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(swapped)}`;
}

const borrowed = new Map<string, ComponentType<{ mode: Mode; alt: string }>>();

export function wordmarkFor(
  worn: ThemeDefinition,
  carried: readonly ThemeDefinition[],
  defaultTheme: ThemeDefinition,
): ComponentType<{ mode: Mode; alt: string }> {
  if (worn.brandLogo || !worn.brandAccent) return worn.Wordmark;
  const owner = [defaultTheme, ...carried].find((theme) => theme.brandLogo);
  if (!owner?.brandLogo) return worn.Wordmark;
  const key = `${worn.id}<${owner.id}`;
  const known = borrowed.get(key);
  if (known) return known;
  const { svg, accent } = owner.brandLogo;
  const colours = worn.brandAccent;
  const src: Record<Mode, string> = {
    light: recolorLogo(svg.light, accent, colours.light),
    dark: recolorLogo(svg.dark, accent, colours.dark),
  };
  const BorrowedWordmark = ({ mode, alt }: { mode: Mode; alt: string }) => (
    <img src={src[mode]} alt={alt} className="h-[90px] w-auto max-w-full object-contain" />
  );
  borrowed.set(key, BorrowedWordmark);
  return BorrowedWordmark;
}

export function useWordmark(): ComponentType<{ mode: Mode; alt: string }> {
  return wordmarkFor(useActiveTheme(), CARRIED_THEMES, DEFAULT_THEME);
}
