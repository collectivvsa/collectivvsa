// The steps of the public tutorial, for organizers and for members, and where each step's picture is
// served from. The pictures show an invented workplace.
import type { Language } from '../../i18n/language';

export type TutorialRole = 'public' | 'participant' | 'organizer';

export type TutorialTrack = 'organizer' | 'participant';

export interface TutorialStep {
  key: string;
  track: TutorialTrack;
  role: TutorialRole;
  path: string;
  tab?: string;
  subTab?: string;
  openThread?: boolean;
  selector: string;
  mode: 'crop' | 'viewport' | 'spotlight';
  pad?: number;
  until?: string;
  untilMargin?: number;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  { key: 'orgCreate', track: 'organizer', role: 'public', path: '/create', selector: 'main', mode: 'viewport', until: 'label:has(#create-way-inbound)', untilMargin: 12 },
  { key: 'orgStart', track: 'organizer', role: 'organizer', path: '/organizer/:code', selector: '[data-tutorial="description"]', mode: 'spotlight' },
  { key: 'orgFlyer', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'manage', selector: '[data-tutorial="flyer"]', mode: 'viewport' },
  { key: 'orgTeam', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'feed', subTab: 'channel-members', openThread: true, selector: '#tabpanel-channel-members', mode: 'viewport' },
  { key: 'orgOrganizing', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'participants', subTab: 'roster-organizing', selector: '#tabpanel-roster-organizing', mode: 'viewport', until: '[data-tutorial="coverage-building"]' },
  { key: 'orgFeed', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'feed', selector: '#tabpanel-feed', mode: 'viewport' },
  { key: 'orgPoll', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'feed', selector: '[data-post-kind="poll"]', mode: 'spotlight' },
  { key: 'orgActions', track: 'organizer', role: 'organizer', path: '/organizer/:code', selector: '[data-tutorial="events"]', mode: 'crop' },
  { key: 'orgUnion', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'union', selector: '#tabpanel-union', mode: 'viewport' },
  { key: 'orgRoster', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'participants', subTab: 'roster-members', selector: '[data-tutorial="roster"]', mode: 'viewport' },
  { key: 'orgData', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'data', selector: '#tabpanel-data', mode: 'viewport' },
  { key: 'orgClose', track: 'organizer', role: 'organizer', path: '/organizer/:code', tab: 'manage', selector: '[data-tutorial="close"]', mode: 'spotlight' },

  { key: 'memberFlyer', track: 'participant', role: 'organizer', path: '/organizer/:code', tab: 'manage', selector: '[data-tutorial="flyer-sheet"]', mode: 'crop' },
  { key: 'memberJoin', track: 'participant', role: 'public', path: '/join/:code', selector: 'main', mode: 'crop', pad: 72 },
  { key: 'memberAbout', track: 'participant', role: 'participant', path: '/participant/:code', selector: '[data-tutorial="description"]', mode: 'spotlight' },
  { key: 'memberTeam', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'feed', subTab: 'channel-team', selector: '#tabpanel-channel-team', mode: 'viewport' },
  { key: 'memberOrganizing', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'participants', subTab: 'roster-organizing', selector: '#tabpanel-roster-organizing', mode: 'viewport', until: '[data-tutorial="ladder"]' },
  { key: 'memberFeed', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'feed', selector: '#tabpanel-feed', mode: 'viewport' },
  { key: 'memberPoll', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'feed', selector: '[data-post-kind="poll"]', mode: 'spotlight' },
  { key: 'memberActions', track: 'participant', role: 'participant', path: '/participant/:code', selector: '[data-tutorial="events"]', mode: 'crop' },
  { key: 'memberUnion', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'union', selector: '#tabpanel-union', mode: 'viewport' },
  { key: 'memberWall', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'participants', subTab: 'roster-members', selector: '[data-tutorial="wall"]', mode: 'viewport' },
  { key: 'memberData', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'data', selector: '#tabpanel-data', mode: 'viewport' },
  { key: 'memberLeave', track: 'participant', role: 'participant', path: '/participant/:code', tab: 'settings', selector: '[data-tutorial="leave"]', mode: 'spotlight' },
];

export const TRACK_FINISH_HREF: Record<TutorialTrack, string> = {
  organizer: '/create',
  participant: '/join',
};

export const TUTORIAL_TRACKS: TutorialTrack[] = ['organizer', 'participant'];

export function stepsForTrack(track: TutorialTrack): TutorialStep[] {
  return TUTORIAL_STEPS.filter((step) => step.track === track);
}

export const TUTORIAL_THEMES = ['dark', 'light'] as const;
export type TutorialTheme = (typeof TUTORIAL_THEMES)[number];

export interface TutorialShots {
  readonly version: string;
  readonly langs: readonly Language[];
}

export const TUTORIAL_SHOT_WIDTHS = [768, 1536] as const;
export type TutorialShotWidth = (typeof TUTORIAL_SHOT_WIDTHS)[number];

export function tutorialShotFile(
  shots: TutorialShots,
  key: string,
  theme: TutorialTheme,
  lang: Language,
  width: TutorialShotWidth = 768,
): string {
  return `/tutorial/${key}-${theme}-${shotLang(shots, lang)}-${width}.webp`;
}

export const DEMO_EMPLOYER: Record<Language, string> = {
  en: 'Riverbend Logistics',
  es: 'Logística Vega del Río',
};

export function shotLang(shots: TutorialShots, lang: Language): Language {
  return shots.langs.includes(lang) ? lang : 'en';
}

export function tutorialShotPath(
  shots: TutorialShots,
  key: string,
  theme: TutorialTheme,
  lang: Language,
  width: TutorialShotWidth = 768,
): string {
  return `${tutorialShotFile(shots, key, theme, lang, width)}?v=${shots.version}`;
}

export function tutorialShotSrcSet(shots: TutorialShots, key: string, theme: TutorialTheme, lang: Language): string {
  return TUTORIAL_SHOT_WIDTHS.map((width) => `${tutorialShotPath(shots, key, theme, lang, width)} ${width}w`).join(', ');
}
