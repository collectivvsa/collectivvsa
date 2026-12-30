// What the demo's address can name: the language it opens in (/demo?lang=es) and the way in (/demo?as=member).
// On the front page a change of language loads the made-up group in that language; inside the group it changes
// only the screens' words.
import i18next from 'i18next';
import { LANGUAGES, setLanguage, type Language } from '../i18n/language';
import { DEMO_PAGE, demoPageAs, type DemoWayIn } from './DemoRoute';

const isLanguage = (value: string | null | undefined): value is Language =>
  typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);

export const DEMO_FRONT_PATH = '/demo';

export interface DemoRouterView {
  readonly state: { readonly location: { readonly pathname: string; readonly state?: unknown } };
  subscribe(listener: () => void): () => void;
}

export function demoPageIn(language: Language): string {
  return `${DEMO_PAGE}?lang=${language}`;
}

export interface DemoFrontState {
  readonly enterAs?: DemoWayIn;
}

export function wayInFromAddress(): DemoWayIn | undefined {
  const asked = new URLSearchParams(window.location.search).get('as');
  return asked === 'organizer' || asked === 'member' ? asked : undefined;
}

export async function takeLanguageFromAddress(): Promise<void> {
  const asked = new URLSearchParams(window.location.search).get('lang');
  if (isLanguage(asked)) await setLanguage(asked);
}

export function followLanguage(router: DemoRouterView, loaded: Language): () => void {
  const restartIfOnFrontPage = () => {
    const now = i18next.language;
    if (router.state.location.pathname === DEMO_FRONT_PATH && isLanguage(now) && now !== loaded) {
      const enterAs = (router.state.location.state as DemoFrontState | null | undefined)?.enterAs;
      window.location.replace(enterAs ? `${demoPageAs(enterAs)}&lang=${now}` : demoPageIn(now));
    }
  };
  i18next.on('languageChanged', restartIfOnFrontPage);
  const unsubscribe = router.subscribe(restartIfOnFrontPage);
  return () => {
    i18next.off('languageChanged', restartIfOnFrontPage);
    unsubscribe();
  };
}
