// Keeps a signed-in member's display settings with their account in the group: applies them on arrival,
// and saves a change made while signed in. A setting chosen before signing in is not sent. Draws nothing.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { displaySettingsKey, getDisplaySettings, putDisplaySettings, type DisplaySettings } from '../api/displaySettings';
import { getLanguage, setLanguage, useLanguage } from '../i18n/language';
import { getTheme, setTheme, useTheme } from '../theme/theme';
import { getActiveTheme, setActiveTheme, useActiveTheme } from '../themes/store';

const same = (a: DisplaySettings, b: DisplaySettings) => a.language === b.language && a.mode === b.mode && a.theme === b.theme;

export function DisplaySettingsSync({ initiativeId }: { initiativeId: string }) {
  const { authFetch } = useAuth();
  const { theme: mode } = useTheme();
  const { language } = useLanguage();
  const look = useActiveTheme().id;
  const synced = useRef<DisplaySettings | undefined>(undefined);
  const shown = useRef(language);
  const [applied, setApplied] = useState(false);
  const query = useQuery({
    queryKey: displaySettingsKey(initiativeId),
    queryFn: () => getDisplaySettings(authFetch, initiativeId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  useEffect(() => {
    if (!query.data || synced.current !== undefined) return;
    const stored = query.data.settings;
    let gone = false;
    let coming: Promise<void> | undefined;
    if (stored) {
      coming = setLanguage(stored.language);
      setTheme(stored.mode);
      setActiveTheme(stored.theme);
    }
    const screen: DisplaySettings = { language: stored?.language ?? getLanguage(), mode: getTheme(), theme: getActiveTheme().id };
    const done = () => {
      if (gone || synced.current !== undefined) return;
      synced.current = screen;
      shown.current = getLanguage();
      setApplied(true);
    };
    if (coming && getLanguage() !== screen.language) void coming.then(done);
    else done();
    return () => {
      gone = true;
    };
  }, [query.data]);

  useEffect(() => {
    const was = synced.current;
    if (!was) return;
    const now: DisplaySettings = { language: language === shown.current ? was.language : language, mode, theme: look };
    shown.current = language;
    if (same(now, was)) return;
    synced.current = now;
    putDisplaySettings(authFetch, initiativeId, now).catch(() => undefined);
  }, [authFetch, initiativeId, language, mode, look, applied]);

  return null;
}
