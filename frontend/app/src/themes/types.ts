// What a theme supplies: its marks, wordmark, colours, avatars and drawings. A theme changes only how the
// app looks.
import type { ComponentType } from 'react';
import type { EncryptionDiagramProps, ThemeArt } from './art';
import type { ShelfGrid } from '../features/data/shelfGrid';
import type { MarkName, MarkProps } from '../components/marks';
import type { NoteMarkProps } from '../components/noteMarks';
import type { CardMarkBands } from '../components/cardMark';
import type { FeedMarkGeometry } from '../components/feedMark';
import type { Theme as Mode } from '../theme/theme';
import type { TutorialShots } from '../features/tutorial/steps';

export interface ThemeDefinition {
  readonly id: string;
  readonly Mark: ComponentType<MarkProps>;
  readonly NoteMark: ComponentType<NoteMarkProps>;
  readonly cardMarkBands: CardMarkBands;
  readonly feedMarks: FeedMarkGeometry;
  readonly markFrame: (name: MarkName) => { readonly w: number; readonly h: number };
  readonly Wordmark: ComponentType<{ mode: Mode; alt: string }>;
  readonly chrome: Readonly<Record<Mode, string>>;
  readonly printLogo: string | null;
  readonly brandLogo?: { readonly svg: Readonly<Record<Mode, string>>; readonly accent: string };
  readonly brandAccent?: Readonly<Record<Mode, string>>;
  readonly illustrationOverhang: boolean;
  readonly joinedMark: { readonly size: number; readonly left: number };
  readonly badgeTab: { readonly marginTop: string; readonly marginBottom: string };
  readonly avatarSrc: (key: string) => string;
  readonly folderColor: (index: number, total: number, shelf?: ShelfGrid) => string;
  readonly meterTickAt: (pct: number, width: number) => number;
  readonly foldedCorner: boolean;
  readonly tutorialShots: TutorialShots | null;
  readonly encryptionDiagram: ComponentType<EncryptionDiagramProps> | null;
  readonly art: ThemeArt;
}

