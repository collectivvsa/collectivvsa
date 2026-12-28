// Opens one of the app's reading pages (the policies, privacy, what an employer can see, the tutorial) on top
// of the page somebody is on, so that a form they are filling in stays as it is.
import { createElement, useCallback, type ComponentType } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { LegalDocKey } from './LegalDoc';

interface Reading {
  path: string;
  depth: number;
}

const legal = (docKey: LegalDocKey) => async (): Promise<ComponentType> => {
  const { default: LegalDoc } = await import('./LegalDoc');
  return () => createElement(LegalDoc, { docKey });
};

const POLICIES: Record<string, () => Promise<ComponentType>> = {
  '/legal': async () => (await import('./LegalIndex')).default,
  '/terms': legal('terms'),
  '/privacy-policy': legal('privacyPolicy'),
  '/acceptable-use': legal('acceptableUse'),
  '/community-standards': legal('communityStandards'),
};

export const READABLE: Record<string, () => Promise<ComponentType>> = {
  ...POLICIES,
  '/privacy': async () => (await import('./Privacy')).default,
  '/what-your-employer-sees': async () => (await import('./EmployerVisibility')).default,
  '/tutorial': async () => (await import('./Tutorial')).default,
};

export const canReadOver = (path: string): boolean => Object.hasOwn(READABLE, path);

const loaded = new Map<string, Promise<ComponentType>>();

export function loadReadable(path: string): Promise<ComponentType> {
  const held = loaded.get(path);
  if (held) return held;
  const page = READABLE[path]!();
  loaded.set(path, page);
  page.catch(() => loaded.delete(path));
  return page;
}

export function warmPolicies(): void {
  for (const path of Object.keys(POLICIES)) void loadReadable(path).catch(() => undefined);
}

function readingIn(state: unknown): Reading | null {
  const reading = (state as { reading?: Partial<Reading> } | null)?.reading;
  return typeof reading?.path === 'string' && canReadOver(reading.path) && typeof reading.depth === 'number' && reading.depth > 0
    ? { path: reading.path, depth: reading.depth }
    : null;
}

export function useReadOver(): { reading: Reading | null; open: (path: string) => void } {
  const navigate = useNavigate();
  const location = useLocation();
  const reading = readingIn(location.state);
  const depth = reading?.depth ?? 0;
  const { pathname, search, state } = location;
  const open = useCallback(
    (path: string) => {
      navigate({ pathname, search }, { state: { ...(state as object | null), reading: { path, depth: depth + 1 } } });
    },
    [navigate, pathname, search, state, depth],
  );
  return { reading, open };
}
