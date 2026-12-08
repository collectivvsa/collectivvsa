// Type declarations for the list of themes the build generates.
declare module 'virtual:cva-themes' {
  export const THEMES: readonly import('./types').ThemeDefinition[];
  export const THEME_IDS: readonly string[];
  export const OFFERED_IDS: readonly string[];
}
