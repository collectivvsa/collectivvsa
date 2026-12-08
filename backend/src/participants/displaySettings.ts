// A member's display settings in a group (language, light or dark, theme), stored on their member row
// encrypted with the content key. Only these three values are ever stored.
import type { Pool, PoolClient } from 'pg';
import { LOCALES, type Locale } from '../i18n/locale.js';

export const DISPLAY_MODES = ['dark', 'light'] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

export const THEME_ID_PATTERN = '^[a-z0-9-]{1,40}$';

export interface DisplaySettings {
  language: Locale;
  mode: DisplayMode;
  theme: string;
}

type Queryable = Pool | PoolClient;

export interface DisplaySettingsKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
}

const THEME_ID = new RegExp(THEME_ID_PATTERN);

export function parseDisplaySettings(raw: string): DisplaySettings | null {
  try {
    const value = JSON.parse(raw) as Partial<DisplaySettings>;
    if (
      (LOCALES as readonly string[]).includes(value.language as string) &&
      (DISPLAY_MODES as readonly string[]).includes(value.mode as string) &&
      typeof value.theme === 'string' &&
      THEME_ID.test(value.theme)
    ) {
      return { language: value.language as Locale, mode: value.mode as DisplayMode, theme: value.theme };
    }
  } catch {
  }
  return null;
}

export async function decodeDisplaySettings(km: DisplaySettingsKeyManager, dekRef: string, enc: Buffer | null): Promise<DisplaySettings | null> {
  if (!enc) return null;
  try {
    return parseDisplaySettings(await km.unwrapDek(dekRef, enc));
  } catch {
    return null;
  }
}

export async function readDisplaySettings(db: Queryable, km: DisplaySettingsKeyManager, participantId: string, dekRef: string): Promise<DisplaySettings | null> {
  const { rows } = await db.query<{ display_settings_enc: Buffer | null }>('select display_settings_enc from participants where id = $1', [participantId]);
  return decodeDisplaySettings(km, dekRef, rows[0]?.display_settings_enc ?? null);
}

export async function writeDisplaySettings(
  db: Queryable,
  km: DisplaySettingsKeyManager,
  participantId: string,
  dekRef: string,
  settings: DisplaySettings,
): Promise<boolean> {
  const enc = await km.wrapDek(dekRef, JSON.stringify({ language: settings.language, mode: settings.mode, theme: settings.theme }));
  const result = await db.query('update participants set display_settings_enc = $2 where id = $1', [participantId, enc]);
  return (result.rowCount ?? 0) > 0;
}
