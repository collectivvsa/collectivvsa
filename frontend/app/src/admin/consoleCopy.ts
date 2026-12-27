// Where the operator console's own wording is downloaded from, one file for each language.
export const CONSOLE_COPY = {
  en: () => import('virtual:console-copy/en'),
  es: () => import('virtual:console-copy/es'),
};
