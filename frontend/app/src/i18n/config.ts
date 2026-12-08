// Sets up translation: English and Spanish, with English for any text not yet translated. The starting
// language comes from the language store.
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en, es } from './appCopy';
import { getLanguage } from './language';

void i18next.use(initReactI18next).init({
  lng: getLanguage(),
  fallbackLng: 'en',
  resources: { en: { translation: en }, es: { translation: es } },
  interpolation: { escapeValue: false },
});

export default i18next;
