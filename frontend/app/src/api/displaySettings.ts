// A member's display settings (language, light or dark, theme), kept with their account in the group.
import type { Fetcher } from './client';
import type { Language } from '../i18n/language';
import type { Theme as Mode } from '../theme/theme';

export interface DisplaySettings {
  language: Language;
  mode: Mode;
  theme: string;
}

export const displaySettingsKey = (initiativeId: string) => ['display-settings', initiativeId] as const;

export function getDisplaySettings(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ settings: DisplaySettings | null }>(`/initiatives/${initiativeId}/display-settings`);
}

export function putDisplaySettings(fetcher: Fetcher, initiativeId: string, settings: DisplaySettings) {
  return fetcher<{ settings: DisplaySettings }>(`/initiatives/${initiativeId}/display-settings`, { method: 'PUT', body: settings });
}
