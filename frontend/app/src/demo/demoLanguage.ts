// The demo's language: the page opens in the one its address names (/demo?lang=es). On the front page a change
// of language loads the made-up group in that language; inside the group it changes only the screens' words.
import i18next from 'i18next';
import { LANGUAGES, setLanguage, type Language } from '../i18n/language';
import { DEMO_PAGE } from './DemoRoute';

const isLanguage = (value: string | null | undefined): value is Language =>
  typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);

export const DEMO_FRONT_PATH = '/demo';

export interface DemoRouterView {
  readonly state: { readonly location: { readonly pathname: string } };
  subscribe(listener: () => void): () => void;
}

export function demoPageIn(language: Language): string {
  return `${DEMO_PAGE}?lang=${language}`;
}

export async function takeLanguageFromAddress(): Promise<void> {
  const asked = new URLSearchParams(window.location.search).get('lang');
  if (isLanguage(asked)) await setLanguage(asked);
}

export function followLanguage(router: DemoRouterView, loaded: Language): () => void {
  const restartIfOnFrontPage = () => {
    const now = i18next.language;
    if (router.state.location.pathname === DEMO_FRONT_PATH && isLanguage(now) && now !== loaded) {
      window.location.replace(demoPageIn(now));
    }
  };
  i18next.on('languageChanged', restartIfOnFrontPage);
  const unsubscribe = router.subscribe(restartIfOnFrontPage);
  return () => {
    i18next.off('languageChanged', restartIfOnFrontPage);
    unsubscribe();
  };
}
