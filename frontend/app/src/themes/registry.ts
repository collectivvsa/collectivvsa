// The themes this build carries and the ones a member may choose, the first being the default.
import { THEMES as BUILT, THEME_IDS, OFFERED_IDS } from 'virtual:cva-themes';
import type { ThemeDefinition } from './types';

export const CARRIED_THEMES: readonly ThemeDefinition[] = BUILT;

CARRIED_THEMES.forEach((theme, i) => {
  if (theme.id !== THEME_IDS[i]) {
    throw new Error(`The theme in src/themes/${THEME_IDS[i]}/ calls itself '${theme.id}': its id must be its folder's name.`);
  }
});

export const THEMES: readonly ThemeDefinition[] = OFFERED_IDS.map((id) => {
  const theme = CARRIED_THEMES.find((candidate) => candidate.id === id);
  if (!theme) throw new Error(`This build offers '${id}', which it does not carry.`);
  return theme;
});

if (THEMES.length === 0) throw new Error('This build offers no theme.');

export const DEFAULT_THEME: ThemeDefinition = THEMES[0]!;

export function tutorialShotsOf(
  carried: readonly ThemeDefinition[],
  defaultTheme: ThemeDefinition,
): ThemeDefinition['tutorialShots'] {
  return [defaultTheme, ...carried].find((theme) => theme.tutorialShots)?.tutorialShots ?? null;
}

export const TUTORIAL_SHOTS = tutorialShotsOf(CARRIED_THEMES, DEFAULT_THEME);

export function findTheme(id: string | null | undefined): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}
