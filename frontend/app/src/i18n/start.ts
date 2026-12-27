// Starts the translations with the reader's language, before anything is drawn.
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { heldCopy } from './copies';
import { getLanguage, type Language } from './language';
import { loadCopy } from './loadCopy';

export async function startTranslations({ also = [] }: { also?: readonly Language[] } = {}): Promise<void> {
  await Promise.all([getLanguage(), ...also].map(loadCopy));
  const languages = [...new Set([getLanguage(), ...also])];
  await i18next.use(initReactI18next).init({
    lng: getLanguage(),
    fallbackLng: 'en',
    resources: Object.fromEntries(languages.map((language) => [language, { translation: heldCopy(language)! }])),
    interpolation: { escapeValue: false },
  });
}
