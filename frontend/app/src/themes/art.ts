// The drawings every theme supplies, one slot per drawn feature. A slot only draws what shared code has
// worked out and passed in.
import type { ComponentType, CSSProperties, ReactNode, RefObject } from 'react';
import type { BookmarkScope } from '../api/bookmarks';
import type { CoverageBuildingKind } from '../api/noShortcuts';
import type { DocumentSummary } from '../api/types';
import type { BadgeRole } from '../components/badgeRole';
import type { ParsedEmblem } from '../components/emblemKeys';
import type { NoteMarkName } from '../components/noteMarks';
import type { ShelfGrid } from '../features/data/shelfGrid';

export interface IllustrationProps {
  className?: string;
}

export interface MeetingCalendarProps {
  month: string;
  day: string;
  weekday: string;
}

export interface ClipboardCardProps {
  heading: string;
  headingAside?: ReactNode;
  header?: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
  arcNote: ReactNode;
}

export interface FlyerPostProps {
  code: string;
  children: ReactNode;
}

export interface EmblemProps {
  emblem: ParsedEmblem;
  size?: number;
  className?: string;
  style?: CSSProperties;
}

export interface BadgeMark {
  label: string;
  glyph: (size: number) => ReactNode;
}

export interface ParticipantBadgeProps {
  username: string;
  subtitle: string;
  ariaLabel: string;
  avatarSrc: string;
  domain: string;
  muted: boolean;
  mutedLabel: string;
  emblem: ParsedEmblem | null;
  standing: BadgeRole;
  level: (BadgeMark & { level: 1 | 2 | 3 }) | null;
  verified: BadgeMark | null;
  seed: string;
}

export const SELF_LEVEL_TILE = 28;

export interface SelfBadgeCardProps {
  name: string;
  roleLabel: string;
  ariaLabel: string;
  avatarSrc: string;
  domain: string;
  standing: BadgeRole;
  emblem: ParsedEmblem | null;
  level: { glyph: ReactNode } | null;
  verified: { glyph: ReactNode } | null;
  seed: string;
}

export interface FolderDrawerProps {
  tab: string;
  onChange: (tab: string) => void;
  tabs: [string, string][];
  'aria-label'?: string;
  onKeyholeClick?: () => void;
  keyholeLabel?: string;
  keyholeActive?: boolean;
  shelf?: ShelfGrid;
}

export interface OpenFolderProps {
  color: string;
  title: string;
  children: ReactNode;
}

export interface EventStackItemProps {
  folded: boolean;
  afterFolded: boolean;
  beforeFolded: boolean;
  position: number;
  onOpen: () => void;
  children: ReactNode;
}

export interface KeyGlyphProps {
  keyNum: 1 | 2;
  fill: string;
  className?: string;
}

export interface BookshelfProps {
  documents: DocumentSummary[];
  onOpen: (id: string) => void;
  onCreate?: () => void;
  addLabel: string;
  verifiedCheck: (size: number, rotate: number) => ReactNode;
}

export interface PaperSheetProps {
  children: ReactNode;
  innerClassName?: string;
  role?: string;
  ariaLabel?: string;
}

export interface BookPageProps {
  title: string;
  meta?: string;
  children: ReactNode;
}

export interface ThermometerProps {
  width: number;
  raw: number;
  majors: readonly number[];
  tone: (pct: number) => string;
}

export interface CoverageFloor {
  id: string;
  name: string;
  countLine: string;
  share: number | null;
  mine: boolean;
}

export interface CoverageBuildingProps {
  floors: CoverageFloor[];
  kind: CoverageBuildingKind;
  unchosen: string | null;
  wide: boolean;
}

export type PaneState = 'lit' | 'dark' | 'glass';

export interface PaneSwatchProps {
  state: PaneState;
  seed: number;
}

export type GuideAccent = 'teal' | 'gold' | 'goldSub' | 'paper' | 'red' | 'redSub' | 'tan';

export interface GuideBoardProps {
  boardRef: RefObject<HTMLDivElement | null>;
  collapsed: boolean;
  onExpand: () => void;
  children: ReactNode;
}

export interface GuideTitleProps {
  collapsed: boolean;
  onToggle: () => void;
  heading: string;
  expandLabel: string;
  collapseLabel: string;
  chevron: ReactNode;
}

export interface GuideIntroProps {
  children: ReactNode;
}

export interface GuideFrameProps {
  seed: number;
  label: string;
  children: ReactNode;
}

export interface GuideNoteProps {
  accent: GuideAccent;
  step: string;
  title: string;
  body: string;
  emphasis?: boolean;
  sub?: boolean;
  attached?: boolean;
  attachedStacked?: boolean;
  bridge?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export interface GuideLearnNoteProps {
  seed: number;
  tilt: number;
  title?: ReactNode;
  mark?: NoteMarkName;
  href?: string;
  children: ReactNode;
}

export interface GuideFlowProps {
  caption?: string;
}

export interface StructureTestMarkProps {
  corner: (top: number) => ReactNode;
}

export interface BookmarkClipProps {
  className?: string;
  title?: string;
}

export interface BookmarkRibbonProps {
  scope: BookmarkScope;
  highPriority?: boolean;
  number: number;
  className?: string;
}

export interface ThemeSwitchProps {
  state: 'light' | 'dark';
}

export interface LanguageSwitchProps {
  state: 'en' | 'es';
  mode: 'light' | 'dark';
}

export interface NoteFoldProps {
  kind: string;
}

export type EncryptionDiagramName = 'message' | 'notify' | 'shred' | 'website';

export interface EncryptionDiagramCopy {
  caption: string;
  steps: readonly { title: string; note: string }[];
  words: Readonly<Record<string, string>>;
}

export interface EncryptionDiagramLabel {
  k: string;
  x: number;
  y: number;
  c: 'cap' | 'sub' | 'name' | 'sub2' | 'tag';
  a: 'start' | 'middle' | 'end';
}

export interface EncryptionDiagramDrawing {
  defs: string;
  shapes: string;
  labels: readonly EncryptionDiagramLabel[];
}

export interface EncryptionDiagramData extends EncryptionDiagramDrawing {
  height: number;
  narrow: EncryptionDiagramDrawing & { viewBox: string };
}

export interface EncryptionDiagramProps {
  which: EncryptionDiagramName;
  copy: EncryptionDiagramCopy;
}

export interface ThemeArt {
  readonly StrikeMegaphone: ComponentType<IllustrationProps>;
  readonly MeetingCalendar: ComponentType<MeetingCalendarProps>;
  readonly SignInClipboard: ComponentType<IllustrationProps>;
  readonly StructureTestMark: ComponentType<StructureTestMarkProps>;
  readonly ClipboardCard: ComponentType<ClipboardCardProps>;
  readonly FlyerPost: ComponentType<FlyerPostProps>;
  readonly PenGlyph: ComponentType<IllustrationProps>;
  readonly Emblem: ComponentType<EmblemProps>;
  readonly ParticipantBadge: ComponentType<ParticipantBadgeProps>;
  readonly SelfBadgeCard: ComponentType<SelfBadgeCardProps>;
  readonly FolderDrawer: ComponentType<FolderDrawerProps>;
  readonly OpenFolder: ComponentType<OpenFolderProps>;
  readonly KeyGlyph: ComponentType<KeyGlyphProps>;
  readonly EventStackItem: ComponentType<EventStackItemProps>;
  readonly Bookshelf: ComponentType<BookshelfProps>;
  readonly PaperSheet: ComponentType<PaperSheetProps>;
  readonly PageDivider: ComponentType<object>;
  readonly BookPage: ComponentType<BookPageProps>;
  readonly Thermometer: ComponentType<ThermometerProps>;
  readonly CoverageBuilding: ComponentType<CoverageBuildingProps>;
  readonly PaneSwatch: ComponentType<PaneSwatchProps>;
  readonly GuideBoard: ComponentType<GuideBoardProps>;
  readonly GuideTitle: ComponentType<GuideTitleProps>;
  readonly GuideIntro: ComponentType<GuideIntroProps>;
  readonly GuideFrame: ComponentType<GuideFrameProps>;
  readonly GuideNote: ComponentType<GuideNoteProps>;
  readonly GuideLearnNote: ComponentType<GuideLearnNoteProps>;
  readonly GuideFlow: ComponentType<GuideFlowProps>;
  readonly BookmarkClip: ComponentType<BookmarkClipProps>;
  readonly BookmarkRibbon: ComponentType<BookmarkRibbonProps>;
  readonly ReplyAlertMark: ComponentType<object>;
  readonly ThemeSwitch: ComponentType<ThemeSwitchProps>;
  readonly LanguageSwitch: ComponentType<LanguageSwitchProps>;
  readonly NoteFold: ComponentType<NoteFoldProps>;
}
