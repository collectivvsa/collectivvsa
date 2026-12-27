// Sets up translation with both languages at once. No page of the app uses this: each starts with the
// reader's language alone (start.ts).
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en, es } from './appCopy';
import { holdCopy } from './copies';
import { getLanguage } from './language';

holdCopy('en', en);
holdCopy('es', es);

void i18next.use(initReactI18next).init({
  lng: getLanguage(),
  fallbackLng: 'en',
  resources: { en: { translation: en }, es: { translation: es } },
  interpolation: { escapeValue: false },
});

export default i18next;
