// The demo's recorded group: the server's answers to every request the app made while a demo member and the
// demo organizer used a fictional group, one file per language. A build without the files offers no demo.

import type { DemoRecording } from './recordingTypes';

export type { DemoRecording, DemoSession, RecordedExchange } from './recordingTypes';

const files = import.meta.glob<DemoRecording>('./world/*.json', { import: 'default' });

function langOf(path: string): string | null {
  return /\/([a-z]{2})\.json$/.exec(path)?.[1] ?? null;
}

export const demoLanguages: string[] = Object.keys(files)
  .map(langOf)
  .filter((l): l is string => l !== null);

export async function loadRecording(lang: string): Promise<DemoRecording | null> {
  const entries = Object.entries(files);
  const match = entries.find(([path]) => langOf(path) === lang) ?? entries[0];
  return match ? await match[1]() : null;
}
