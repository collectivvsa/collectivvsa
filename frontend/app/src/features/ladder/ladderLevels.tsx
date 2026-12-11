// The Stepping forward mark on members' avatars, for exactly the levels the server sends this reader:
// level 1 to the organizers only, levels 2 and 3 to every member, and the reader's own level, shown to
// them alone.
import { createContext, useContext, useId, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { ladderQuery } from '../../api/noShortcuts';
import { NoteMark, type NoteMarkName } from '../../components/noteMarks';
import { useTeamThreadOpener } from '../teamThread/teamThreadOpener';
import { shownName } from '../../crypto/openedNames';
import type { SealedName } from '../../api/types';

export type ShownLevel = 1 | 2 | 3;
export interface LevelEntry {
  level: ShownLevel;
  name: string;
  teamThread: boolean;
  sealedName?: SealedName | null;
}

export const LEVEL_MARKS: Record<ShownLevel, { mark: NoteMarkName; fill: string }> = {
  1: { mark: 'thread', fill: 'var(--mark-pale)' },
  2: { mark: 'groupHat', fill: 'var(--mark-pale)' },
  3: { mark: 'picket', fill: 'var(--mark-gold)' },
};

export function levelLabel(t: TFunction, level: ShownLevel): string {
  return level === 1 ? t('ladder.level1') : level === 2 ? t('ladder.level2') : t('ladder.listPublic');
}

const EMPTY: ReadonlyMap<string, LevelEntry> = new Map();
const LadderLevelsContext = createContext<ReadonlyMap<string, LevelEntry>>(EMPTY);

// One read per dashboard. A name is the sealed one once it opens and checks, otherwise the member's
// handle.
export function LadderLevelsProvider({
  initiativeId,
  me,
  children,
}: {
  initiativeId: string;
  me?: { handle: string; name: string } | null;
  children: ReactNode;
}) {
  const { authFetch } = useAuth();
  const query = useQuery(ladderQuery(authFetch, initiativeId));
  const meHandle = me?.handle;
  const meName = me?.name;
  const map = useMemo(() => {
    const out = new Map<string, LevelEntry>();
    const add = (level: ShownLevel, list: { handle: string; name: string; sealedName?: SealedName | null; teamThread?: boolean }[] | undefined) => {
      for (const n of list ?? []) {
        out.set(n.handle, {
          level,
          get name() {
            return shownName(n.sealedName, n.name, n.handle) ?? n.handle;
          },
          teamThread: n.teamThread === true,
          sealedName: n.sealedName ?? null,
        });
      }
    };
    add(1, query.data?.open);
    add(2, query.data?.group);
    add(3, query.data?.public);
    const mine = query.data?.mine ?? 0;
    if (meHandle && mine >= 1 && !out.has(meHandle)) out.set(meHandle, { level: mine as ShownLevel, name: meName ?? '', teamThread: false });
    return out;
  }, [query.data, meHandle, meName]);
  return <LadderLevelsContext.Provider value={map}>{children}</LadderLevelsContext.Provider>;
}

export function useLadderLevelMap(): ReadonlyMap<string, LevelEntry> {
  return useContext(LadderLevelsContext);
}

export function useLadderLevel(handle: string | null | undefined): LevelEntry | null {
  const map = useContext(LadderLevelsContext);
  return handle ? (map.get(handle) ?? null) : null;
}

// For the organizers, a stepped-forward member's badge opens that member's conversation with the
// organizing team.
export function BadgeWriteTarget({ handle, children }: { handle: string | null; children: ReactNode }) {
  const { t } = useTranslation();
  const entry = useLadderLevel(handle);
  const open = useTeamThreadOpener();
  if (!handle || !entry?.teamThread || !open) return <>{children}</>;
  const label = t('ladder.writeAria', { username: entry.name });
  return (
    <button
      type="button"
      onClick={() => open({ handle, name: entry.name })}
      title={label}
      aria-label={label}
      className="mark-lift block w-full cursor-pointer border-none bg-transparent p-0"
    >
      {children}
    </button>
  );
}

export function LevelMark({ level, size }: { level: ShownLevel; size: number }) {
  const { t } = useTranslation();
  const { mark, fill } = LEVEL_MARKS[level];
  const label = levelLabel(t, level);
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex leading-none" data-level={level}>
      <NoteMark name={mark} fill={fill} secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" size={size} />
    </span>
  );
}

export function LevelMarkGlyph({ level, size }: { level: ShownLevel; size: number }) {
  const { t } = useTranslation();
  const { mark, fill } = LEVEL_MARKS[level];
  return (
    <>
      <title>{levelLabel(t, level)}</title>
      <NoteMark name={mark} fill={fill} secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" size={size} />
    </>
  );
}

export function WithLevel({ handle, children }: { handle: string | null | undefined; children: (level: ShownLevel | null) => ReactNode }) {
  const entry = useLadderLevel(handle);
  return <>{children(entry?.level ?? null)}</>;
}

export function LevelLegend() {
  const { t } = useTranslation();
  const headingId = useId();
  const entries: { level: ShownLevel; label: string }[] = [
    { level: 1, label: t('ladder.listLeads') },
    { level: 2, label: t('ladder.listGroup') },
    { level: 3, label: t('ladder.listPublic') },
  ];
  return (
    <div className="mb-4" data-testid="level-legend">
      <div id={headingId} className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
        {t('ladder.heading')}
      </div>
      <ul aria-labelledby={headingId} className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
        {entries.map((e) => (
          <li key={e.level} className="flex items-center gap-2 min-w-0">
            <span aria-hidden="true" className="inline-flex shrink-0 leading-none" data-legend-level={e.level}>
              <NoteMark name={LEVEL_MARKS[e.level].mark} fill={LEVEL_MARKS[e.level].fill} secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" size={26} />
            </span>
            <span className="min-w-0">{e.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
