// The text a reader sees for a post: sealed words opened on this device, and the server's own
// announcements shown in the reader's language when their stored text matches one the app knows.
import type { TFunction } from 'i18next';
import type { Post } from '../../api/types';
import { openedFieldText, openedPostWords } from '../../crypto/openedTexts';

export type AnnouncementKey =
  | 'unionDriveStarted'
  | 'strikeScheduled'
  | 'meetingScheduled'
  | 'codeIsEnoughOn'
  | 'codeIsEnoughOff'
  | 'inviteCodeChanged'
  | 'majorityTestStarted';

const SERVER_TEXT: ReadonlyArray<readonly [text: string, key: AnnouncementKey]> = [
  [
    "Pledges for a union are open here. If you'd support forming a union, add your pledge in the Union tab. Only the total is ever shown, never who pledged.",
    'unionDriveStarted',
  ],
  ['A strike is scheduled. See the date and details on the strike card above, and commit to join if you can.', 'strikeScheduled'],
  ['A meeting is scheduled. See the date and details on the meeting card above, and RSVP if you can make it.', 'meetingScheduled'],
  [
    'The organizer now lets people join with the invite code alone. Anyone who has the code can join and read everything here, including earlier posts.',
    'codeIsEnoughOn',
  ],
  [
    'Joining with the invite code alone is off again. New members need to confirm workplace access. Members who joined with the code stay.',
    'codeIsEnoughOff',
  ],
  [
    'The organizer changed the invite code. Flyers, QR codes and links with the old one no longer let anyone join. Everyone already here stays and signs in as before. The organizing team has the new code.',
    'inviteCodeChanged',
  ],
  ["A structure test has started. See it above, and say privately whether you're in.", 'majorityTestStarted'],

  [
    'Joining with the invite code alone is off again. New members need to verify workplace access. Members who joined with the code stay.',
    'codeIsEnoughOff',
  ],
  [
    "Pledges for a union are open here. If you'd support forming a union, add your anonymous pledge in the Union tab. Only the total is ever shown, never who pledged.",
    'unionDriveStarted',
  ],
  [
    "A union drive has started here. If you'd support forming a union, add your anonymous pledge in the Union tab \u2014 only the total is ever shown, never who pledged.",
    'unionDriveStarted',
  ],
  ['A strike is scheduled. See the date and details on the strike card above \u2014 commit to join if you can.', 'strikeScheduled'],
  ['An in-person meeting is scheduled. See the date and details on the meeting card above \u2014 RSVP if you can make it.', 'meetingScheduled'],
  [
    "A union drive has started here. If you'd support forming a union, add your anonymous pledge in the Union tab. Only the total is ever shown, never who pledged.",
    'unionDriveStarted',
  ],
  ["A majority test has started. See it above, and say privately whether you're in.", 'majorityTestStarted'],
];

const BY_TEXT: ReadonlyMap<string, AnnouncementKey> = new Map(SERVER_TEXT);

export const DOCUMENT_SHARED_PREFIX = 'New document shared: ';

export type RecognisedAnnouncement = { key: AnnouncementKey } | { key: 'documentShared'; title: string };

// A shared document's sealed title is opened with the key of the announcement's channel.
export function documentRefTitle(
  ref: { title: string; titleSealed?: true },
  audience: Post['audience'] | undefined,
): { state: 'open'; text: string; history?: true } | { state: 'pending' | 'locked' | 'unreadable' } {
  if (!ref.titleSealed) return { state: 'open', text: ref.title };
  const opened = openedFieldText(ref.title, 'document-title', audience === 'verified' ? 'verified' : 'all', { author: '', parent: null, place: '' });
  return opened.state === 'open' ? { state: 'open', text: opened.text, ...(opened.history ? { history: true as const } : {}) } : { state: opened.state };
}

// A document announcement counts as the app's own only when it carries the document's title sealed. Every
// other announcement is a fixed text.
export function announcementIsOurs(match: RecognisedAnnouncement, post: { documentRef?: { titleSealed?: true } | null }): boolean {
  return match.key !== 'documentShared' || post.documentRef?.titleSealed === true;
}

export function recogniseAnnouncement(content: string): RecognisedAnnouncement | null {
  const key = BY_TEXT.get(content);
  if (key) return { key };
  if (content.startsWith(DOCUMENT_SHARED_PREFIX) && content.length > DOCUMENT_SHARED_PREFIX.length) {
    return { key: 'documentShared', title: content.slice(DOCUMENT_SHARED_PREFIX.length) };
  }
  return null;
}

// Sealed words open only under the author, thread and channel they are shown with, and only if they match
// their franking tag. Plain words that are not a known announcement are shown exactly as stored.
export function postDisplayText(
  post: Pick<Post, 'automated' | 'content' | 'authorType' | 'authorHandle' | 'replyTo' | 'frankingTag'> & {
    textSealed?: true;
    audience?: Post['audience'];
    documentRef?: Post['documentRef'];
    strikeEvent?: Post['strikeEvent'];
    meetingEvent?: Post['meetingEvent'];
    testEvent?: Post['testEvent'];
  },
  t: TFunction,
): string {
  const content = post.content ?? '';
  if (post.textSealed) {
    const opened = openedPostWords({ ...post, content });
    switch (opened.state) {
      case 'open':
        return opened.text;
      case 'pending':
        return '';
      case 'locked':
        return t('inviteWords.lockedMessage');
      case 'unreadable':
        return t('feed.sealedUnreadable');
    }
  }
  if (!post.automated) return content;
  const match = recogniseAnnouncement(content);
  if (!match) return content;
  switch (match.key) {
    case 'unionDriveStarted':
      return t('feedAnnouncements.unionDriveStarted');
    case 'strikeScheduled':
      return t('feedAnnouncements.strikeScheduled');
    case 'meetingScheduled':
      return t('feedAnnouncements.meetingScheduled');
    case 'codeIsEnoughOn':
      return t('feedAnnouncements.codeIsEnoughOn');
    case 'codeIsEnoughOff':
      return t('feedAnnouncements.codeIsEnoughOff');
    case 'inviteCodeChanged':
      return t('feedAnnouncements.inviteCodeChanged');
    case 'majorityTestStarted':
      return t('feedAnnouncements.majorityTestStarted');
    case 'documentShared': {
      if (!post.documentRef?.titleSealed) return t('feedAnnouncements.documentShared', { title: match.title });
      const title = documentRefTitle(post.documentRef, post.audience);
      switch (title.state) {
        case 'open':
          return t('feedAnnouncements.documentShared', { title: title.text });
        case 'pending':
          return '';
        case 'locked':
          return t('feedAnnouncements.documentSharedLocked');
        case 'unreadable':
          return t('feed.sealedUnreadable');
      }
    }
  }
}
