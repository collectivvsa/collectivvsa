// The CollectivvsA theme: its stylesheets, fonts, marks, logos, browser colours and drawings.
import './tokens.css';
import './theme.css';
import './fonts';
import type { ThemeDefinition } from '../types';
import { BookPage, PageDivider, PaperSheet } from './art/BookPage';
import { BookmarkClip } from './art/BookmarkClip';
import { BookmarkRibbon } from './art/BookmarkRibbon';
import { Bookshelf } from './art/Bookshelf';
import { ClipboardCard } from './art/ClipboardCard';
import { CoverageBuilding, PaneSwatch } from './art/CoverageBuilding';
import { Emblem } from './art/Emblems';
import { ParticipantBadge } from './art/ParticipantBadge';
import { SelfBadgeCard } from './art/SelfBadgeCard';
import { FlyerPost } from './art/FlyerPost';
import { folderColor, FolderDrawer } from './art/FolderDrawer';
import { KeyGlyph } from './art/KeyGlyph';
import { EventStackItem } from './art/EventStackItem';
import { LanguageSwitch } from './art/LanguageSwitch';
import { NoteFold } from './art/NoteFold';
import { EncryptionDiagram } from './art/EncryptionDiagram';
import { Flow, GuideBoard, GuideTitle, IntroCard, LearnNote, Node, RopedFrame } from './art/OrganizerGuide';
import { OpenFolder } from './art/OpenFolder';
import { MeetingCalendar } from './art/MeetingCalendar';
import { PenGlyph } from './art/PenGlyph';
import { ReplyAlertMark } from './art/ReplyAlertMark';
import { SignInClipboard } from './art/SignInClipboard';
import { StrikeMegaphone } from './art/StrikeMegaphone';
import { StructureTestMark } from './art/StructureTestMark';
import { Thermometer, thermometerTickAt } from './art/Thermometer';
import { ThemeSwitch } from './art/ThemeSwitch';
import { EmblemMark, emblemMarkFrame } from './EmblemMark';
import { EmblemNoteMark } from './EmblemNoteMark';
import { CARD_MARK_BANDS } from './cardMarkBands';
import { FEED_MARKS } from './feedMarks';
import logoLight from './logo-light.svg';
import logoLightSvg from './logo-light.svg?raw';
import logoDarkSvg from './logo-dark.svg?raw';
import { TUTORIAL_SHOT_LANGS, TUTORIAL_SHOTS_VERSION } from './tutorialShots';
import { CollectivvsaWordmark } from './Wordmark';

const collectivvsa: ThemeDefinition = {
  id: 'collectivvsa',
  Mark: EmblemMark,
  NoteMark: EmblemNoteMark,
  cardMarkBands: CARD_MARK_BANDS,
  feedMarks: FEED_MARKS,
  markFrame: emblemMarkFrame,
  Wordmark: CollectivvsaWordmark,
  chrome: { dark: '#1b1912', light: '#fbf8f0' },
  printLogo: logoLight,
  brandLogo: { svg: { light: logoLightSvg, dark: logoDarkSvg }, accent: '#e8a93a' },
  illustrationOverhang: true,
  joinedMark: { size: 50, left: 0 },
  badgeTab: { marginTop: '-4%', marginBottom: '-6%' },
  avatarSrc: (key) => `${import.meta.env.BASE_URL}avatars/${key}.png`,
  folderColor,
  meterTickAt: thermometerTickAt,
  foldedCorner: true,
  tutorialShots: { version: TUTORIAL_SHOTS_VERSION, langs: TUTORIAL_SHOT_LANGS },
  encryptionDiagram: EncryptionDiagram,
  art: {
    StrikeMegaphone,
    MeetingCalendar,
    SignInClipboard,
    StructureTestMark,
    ClipboardCard,
    FlyerPost,
    PenGlyph,
    Emblem,
    ParticipantBadge,
    SelfBadgeCard,
    FolderDrawer,
    OpenFolder,
    KeyGlyph,
    EventStackItem,
    Bookshelf,
    PaperSheet,
    PageDivider,
    BookPage,
    Thermometer,
    CoverageBuilding,
    PaneSwatch,
    GuideBoard,
    GuideTitle,
    GuideIntro: IntroCard,
    GuideFrame: RopedFrame,
    GuideNote: Node,
    GuideLearnNote: LearnNote,
    GuideFlow: Flow,
    BookmarkClip,
    BookmarkRibbon,
    ReplyAlertMark,
    ThemeSwitch,
    LanguageSwitch,
    NoteFold,
  },
};

export default collectivvsa;
