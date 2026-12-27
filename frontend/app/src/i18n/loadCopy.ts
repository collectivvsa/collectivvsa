// Downloads the wording of one language, when it is first needed. The operator console's wording is separate,
// and only the console asks for it.
import i18next from 'i18next';
import { holdCopy, heldCopy, type Copy } from './copies';
import { APP_COPY } from './copyFiles';
import type { Language } from './detect';

type Loaders = Readonly<Record<Language, () => Promise<{ default: Copy }>>>;
let extra: Loaders | null = null;
export function alsoLoad(loaders: Loaders): void {
  extra = loaders;
}

const loading = new Map<Language, Promise<void>>();

export function loadCopy(language: Language): Promise<void> {
  if (heldCopy(language)) return Promise.resolve();
  let started = loading.get(language);
  if (!started) {
    started = Promise.all([APP_COPY[language](), extra ? extra[language]() : null])
      .then(([app, own]) => {
        const copy = own ? { ...app.default, ...own.default } : app.default;
        holdCopy(language, copy);
        if (i18next.isInitialized) i18next.addResourceBundle(language, 'translation', copy);
      })
      .finally(() => loading.delete(language));
    loading.set(language, started);
  }
  return started;
}
