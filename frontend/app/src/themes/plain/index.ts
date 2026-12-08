// The plain theme: line icons, neutral colours and simple versions of the drawn features. In a copy built
// from the public code it is the only theme.
import './tokens.css';
import type { ThemeDefinition } from '../types';
import { CARD_MARK_BANDS } from './cardMarkBands';
import { FEED_MARKS } from './feedMarks';
import { PlainClipboardCard } from './art/ClipboardCard';
import { PlainParticipantBadge, PlainSelfBadgeCard } from './art/Badges';
import { PlainEmblem } from './art/Emblem';
import { PlainBookmarkClip, PlainBookmarkRibbon, PlainNoteFold, PlainReplyAlertMark } from './art/Feed';
import { PlainLanguageSwitch, PlainThemeSwitch } from './art/Switches';
import { PlainGuideBoard, PlainGuideFlow, PlainGuideFrame, PlainGuideIntro, PlainGuideLearnNote, PlainGuideNote, PlainGuideTitle } from './art/Guide';
import { PlainCoverageBuilding, plainMeterTickAt, PlainPaneSwatch, PlainThermometer } from './art/Meters';
import { PlainFolderDrawer, plainFolderColor, PlainKeyGlyph, PlainOpenFolder } from './art/Data';
import { PlainEventStackItem } from './art/EventStack';
import { PlainBookPage, PlainBookshelf, PlainPageDivider, PlainPaperSheet } from './art/Documents';
import { plainAvatarSrc } from './avatar';
import {
  PlainFlyerPost,
  PlainMeetingCalendar,
  PlainPenGlyph,
  PlainSignInClipboard,
  PlainStructureTestMark,
  PlainStrikeMegaphone,
} from './art/Illustrations';
import { LineMark, LineNoteMark, lineMarkFrame, PlainWordmark } from './LineMark';

const plain: ThemeDefinition = {
  id: 'plain',
  Mark: LineMark,
  NoteMark: LineNoteMark,
  cardMarkBands: CARD_MARK_BANDS,
  feedMarks: FEED_MARKS,
  markFrame: lineMarkFrame,
  Wordmark: PlainWordmark,
  brandAccent: { light: '#2563eb', dark: '#5b9cf6' },
  illustrationOverhang: false,
  joinedMark: { size: 32, left: 9 },
  badgeTab: { marginTop: '0', marginBottom: '0' },
  chrome: { dark: '#15171a', light: '#f5f6f8' },
  printLogo: null,
  avatarSrc: plainAvatarSrc,
  folderColor: plainFolderColor,
  meterTickAt: plainMeterTickAt,
  foldedCorner: false,
  tutorialShots: null,
  encryptionDiagram: null,
  art: {
    StrikeMegaphone: PlainStrikeMegaphone,
    MeetingCalendar: PlainMeetingCalendar,
    SignInClipboard: PlainSignInClipboard,
    StructureTestMark: PlainStructureTestMark,
    ClipboardCard: PlainClipboardCard,
    FlyerPost: PlainFlyerPost,
    PenGlyph: PlainPenGlyph,
    Emblem: PlainEmblem,
    ParticipantBadge: PlainParticipantBadge,
    SelfBadgeCard: PlainSelfBadgeCard,
    FolderDrawer: PlainFolderDrawer,
    OpenFolder: PlainOpenFolder,
    KeyGlyph: PlainKeyGlyph,
    EventStackItem: PlainEventStackItem,
    Bookshelf: PlainBookshelf,
    PaperSheet: PlainPaperSheet,
    PageDivider: PlainPageDivider,
    BookPage: PlainBookPage,
    Thermometer: PlainThermometer,
    CoverageBuilding: PlainCoverageBuilding,
    PaneSwatch: PlainPaneSwatch,
    GuideBoard: PlainGuideBoard,
    GuideTitle: PlainGuideTitle,
    GuideIntro: PlainGuideIntro,
    GuideFrame: PlainGuideFrame,
    GuideNote: PlainGuideNote,
    GuideLearnNote: PlainGuideLearnNote,
    GuideFlow: PlainGuideFlow,
    BookmarkClip: PlainBookmarkClip,
    BookmarkRibbon: PlainBookmarkRibbon,
    ReplyAlertMark: PlainReplyAlertMark,
    ThemeSwitch: PlainThemeSwitch,
    LanguageSwitch: PlainLanguageSwitch,
    NoteFold: PlainNoteFold,
  },
};

export default plain;
