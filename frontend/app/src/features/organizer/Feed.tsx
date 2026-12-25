// The general feed as the organizer and co-organizers see it: messages, bookmarks, search, and the
// composer for updates, replies, polls, strikes, meetings and structure tests. A search term goes to the
// server in the request body, and sealed messages are matched in this browser.
import { pollShown } from '../feed/sealedPoll';
import { tallyAt } from '../feed/pollPositions';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, DateTimePicker, Field, TextInput } from '../../components/ui';
import type { DateTimePickerHandle } from '../../components/ui';
import { PenGlyph } from '../../components/PenGlyph';
import { useAuth } from '../../auth/AuthContext';
import { createPost, isSittingOrganizerPost, submitPollResponse, type PollAnswer } from '../../api/posts';
import { channelForAudience, postsQueryKey, prependPostIfNew } from '../../api/postsCache';
import { postKind } from '../feed/postKind';
import { labelBody, PostLabelChoice, type ChosenLabel } from '../feed/PostLabelChoice';
import { StrikeVoteLines } from '../feed/StrikeVoteLines';
import { FinalTotalsLine } from '../feed/FinalTotalsLine';
import { useWorkforceSize } from '../workforce/useWorkforceSize';
import { MajorityTestComposer } from '../majorityTest/MajorityTestComposer';
import { useMajorityTest } from '../majorityTest/useMajorityTest';
import { StrikeScheduleForm, MeetingScheduleForm } from './EventScheduleForms';
import type { PollAnswers, Post } from '../../api/types';
import { ChatLog } from '../feed/ChatLog';
import { ChatIdentityNotice } from '../feed/ChatIdentityNotice';
import { composerErrorMessage, isMuteRefusal, isPauseRefusal } from '../feed/composerError';
import { offersReport, ReportAction, sealedTextOf, useReportingPostId } from '../feed/ReportAction';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../feed/NewMessagesDivider';
import { MessageRow } from '../feed/MessageRow';
import { useBookmarks } from '../feed/useBookmarks';
import { ReferencesNote } from '../feed/ReferencesNote';
import { useLeadNames } from '../feed/useLeadNames';
import { MentionList, mentionCandidates, useMentionPicker } from '../feed/useMentionPicker';
import { useReferences } from '../feed/useReferences';
import { BookmarkablePost } from '../feed/BookmarkablePost';
import { BookmarkBar } from '../feed/BookmarkBar';
import { AnchoredChat } from '../chat/AnchoredChat';
import { useAnchor } from '../chat/anchorMode';
import { AnchorToggle } from '../chat/AnchorToggle';
import { ComposerBubble } from '../chat/ComposerBubble';
import { composerModeButtonClass } from '../chat/composerModes';
import { SeekPostContext, useSeekPost } from '../feed/useSeekPost';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { withSealedMatches } from '../search/sealedMatches';
import { DocumentTitleSealNote, PostSealNote } from '../e2ee/PostSealNote';
import { feedMessageText, feedPollText, hasDuplicateOptions, TEXT_LIMITS, writerAuthor } from '../feed/sealedComposer';
import { searchInitiative } from '../../api/search';
import { useFeedChannel } from '../feed/feedChannel';
import { useOpenMarker } from '../feed/openMarker';
import { OwnUpdateMessage } from '../feed/OwnUpdateMessage';
import { EditedNote } from '../feed/EditedNote';
import { DeletedPostNote } from '../feed/DeletedPostNote';
import { listPostDeletions, dismissPostDeletion, dismissAllPostDeletions, type PostDeletionMarker } from '../../api/posts';
import { useDismissedReplyAlerts } from '../feed/useDismissedReplyAlerts';
import { AgreeBar } from '../feed/AgreeBar';
import { PhotoAttachField } from '../feed/PhotoAttachField';
import { PdfAttachField } from '../feed/PdfAttachField';
import type { PdfAttachment } from '../feed/fileAttach';
import { MEDIA_UPLOADS_ENABLED } from '../../config/features';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import { EventBadge } from '../feed/EventBadge';
import { DocumentLinkButton } from '../documents/DocumentLinkButton';
import { PollResults } from '../feed/PollResults';
import { PollAnswerControls, respondedCount, withOwnAnswer } from '../feed/PollAnswerControls';
import { NextUpdate } from '../../components/NextUpdate';
import { useCountsRefresh } from '../../api/countsRefresh';
import { noteVoteChanged, shownTally } from '../../api/ownCounts';
import { getInitiative } from '../../api/initiatives';
import { PollAnswersField } from '../feed/PollAnswersField';
import { formatPostAuthor } from '../feed/formatAuthor';
import { postDisplayText } from '../feed/automatedAnnouncement';
import { Linkify } from '../../components/Linkify';
import { AnnouncementText, linkedAnnouncements, useAnnouncementLinks, type AnnouncementTarget, type EventKind } from '../feed/announcementLinks';
import { useAnnouncementLanding } from '../feed/announcementLanding';
import { PostAdminActions } from './PostAdminActions';
import { WriteToAuthorAction } from '../feed/WriteToAuthorAction';
import { formatDateTime } from '../../i18n/dates';
import { shownMentions, shownName, useOpenedNames } from '../../crypto/openedNames';
import { isMine, namesMe as namesHandle } from '../feed/byHandle';

const MIN_OPTIONS = 2;

type ComposerMode = 'update' | 'poll' | 'strike' | 'meeting' | 'test' | 'reply';

type FeedItem = { kind: 'post'; post: Post } | { kind: 'deletion'; marker: PostDeletionMarker };

function mergeDeletions(posts: Post[], markers: PostDeletionMarker[] | undefined): FeedItem[] {
  if (!markers || markers.length === 0) return posts.map((post) => ({ kind: 'post', post }));
  const items: FeedItem[] = [
    ...posts.map((post): FeedItem => ({ kind: 'post', post })),
    ...markers.map((marker): FeedItem => ({ kind: 'deletion', marker })),
  ];
  const at = (i: FeedItem) => (i.kind === 'post' ? i.post.createdAt : i.marker.postCreatedAt);
  return items.sort((a, b) => at(a).localeCompare(at(b)));
}

export function Feed({
  initiativeId,
  posts,
  strikeDate,
  checkinActive = false,
  meetingDate,
  hasExistingUnion,
  mutedHandles,
  myUsername = null,
  viewer = { role: 'organizer' },
  focusTarget,
  focusNonce,
  onOpenDocuments,
  onLoadOlder,
  hasMore,
  isLoadingOlder,
  onLoadNewer,
  hasNewer,
  isLoadingNewer,
  loadAround,
  onJumpToNewest,
  readAt,
  markerReady,
  onRead,
  seekRequest = null,
  onSeekDone,
}: {
  initiativeId: string;
  posts: Post[];
  seekRequest?: { id: string; createdAt: string; nonce: number } | null;
  onSeekDone?: (nonce: number) => void;
  onOpenDocuments?: (documentId: string) => void;
  strikeDate: string | null;
  checkinActive?: boolean;
  meetingDate: string | null;
  hasExistingUnion?: boolean;
  mutedHandles: Set<string>;
  myUsername?: string | null;
  viewer?: { role: 'organizer'; handle?: string | null } | { role: 'coOrganizer'; handle: string | null };
  focusTarget?: 'chat' | 'update' | 'poll' | 'meeting' | 'strike' | 'test';
  focusNonce?: number;
  onLoadOlder?: () => void;
  hasMore?: boolean;
  isLoadingOlder?: boolean;
  onLoadNewer?: () => void;
  hasNewer?: boolean;
  isLoadingNewer?: boolean;
  loadAround?: (target: { id: string; createdAt: string }) => Promise<void>;
  onJumpToNewest?: () => void | Promise<void>;
  readAt: string;
  markerReady: boolean;
  onRead: (iso: string) => void;
}) {
  const { t, i18n } = useTranslation();
  useOpenedTexts();
  const reportingId = useReportingPostId();
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const composerError = (err: unknown, genericKey: string) => {
    if (isMuteRefusal(err)) void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
    if (isPauseRefusal(err)) void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
    return composerErrorMessage(t, err, genericKey);
  };
  const bm = useBookmarks(initiativeId);
  const feedChannel = useFeedChannel();
  const refs = useReferences(initiativeId, feedChannel === 'room' ? 'room' : 'feed');
  const announcementLinks = useAnnouncementLinks();
  const presentCards = announcementLinks?.present;
  const linkedPosts = useMemo(
    () => (presentCards ? linkedAnnouncements(posts, presentCards, !hasNewer) : new Map<string, AnnouncementTarget>()),
    [posts, presentCards, hasNewer],
  );
  const leadNames = useLeadNames(initiativeId);
  const { seek, seeking, missing } = useSeekPost({ onLoadOlder, hasMore, loadAround });
  useEffect(() => {
    if (!seekRequest) return;
    seek({ id: seekRequest.id, createdAt: seekRequest.createdAt });
    onSeekDone?.(seekRequest.nonce);
  }, [seekRequest?.nonce]);

  const [mode, setMode] = useState<ComposerMode>('update');
  const { setComposerOpen, revealPost, anchored } = useAnchor();
  const [postedNonce, setPostedNonce] = useState(0);
  useEffect(() => {
    if (postedNonce > 0 && anchored) setComposerOpen(false);
  }, [postedNonce, anchored, setComposerOpen]);
  const toLogEnd = () => {
    if (anchored) return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('feed-log')?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      } catch {
      }
    });
  };
  const landing = useAnnouncementLanding({ posts, seek, onMissed: toLogEnd });
  const { arm: armLanding } = landing;
  useEffect(() => {
    if (mode === 'strike' || mode === 'meeting' || mode === 'test') armLanding();
  }, [mode, armLanding]);
  const landOwnPost = async ({ post, toLog = false, announcement, goTo = false, own = false }: { post?: Post; toLog?: boolean; announcement?: EventKind; goTo?: boolean; own?: boolean }) => {
    try {
      if (hasNewer && onJumpToNewest) await onJumpToNewest();
      else if (!post) await queryClient.invalidateQueries({ queryKey: postsQueryKey(initiativeId) });
    } catch {
    }
    if (post) prependPostIfNew(queryClient, initiativeId, post);
    if (toLog) setMode('update');
    setPostedNonce((n) => n + 1);
    if (announcement) landing.land(announcement, post ?? null);
    else if (goTo && post) landing.land(null, post);
    else if (own && post) landing.land(null, post, true);
    else if (toLog) toLogEnd();
  };
  const testRunning = useMajorityTest(initiativeId) !== null;

  useEffect(() => {
    if (focusNonce === undefined) return;
    const isComposer = focusTarget !== undefined && focusTarget !== 'chat';
    if (isComposer) setMode(focusTarget);
    if (isComposer) setComposerOpen(true);
    if (!anchored) {
      const el = document.getElementById(isComposer ? 'feed-composer' : 'feed-log');
      try {
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    }
  }, [focusNonce]);

  const [content, setContent] = useState('');
  const [notify, setNotify] = useState(false);
  const [updateImage, setUpdateImage] = useState<string | null>(null);
  const [updatePdf, setUpdatePdf] = useState<PdfAttachment | null>(null);
  const [updateError, setUpdateError] = useState('');
  const { ref: contentRef, insert: insertContentEmoji } = useCursorInsert(content, setContent);

  const isMainOrganizer = viewer.role === 'organizer';
  const sealingAuthor = writerAuthor(viewer.role === 'organizer' ? viewer : { role: 'member', handle: viewer.handle });
  // For the organizer alone: a note, where a post was, that one of the organizers deleted a post they did
  // not write, naming them. Dismissing a note deletes it on the server.
  const deletionsQuery = useQuery({
    queryKey: ['post-deletions', initiativeId],
    queryFn: () => listPostDeletions(authFetch, initiativeId),
    enabled: isMainOrganizer,
  });
  type DeletionPage = { markers: PostDeletionMarker[]; total: number };
  const dismissDeletion = useMutation({
    mutationFn: (markerId: string) => dismissPostDeletion(authFetch, initiativeId, markerId),
    onMutate: (markerId: string) => {
      queryClient.setQueryData<DeletionPage>(['post-deletions', initiativeId], (old) =>
        old
          ? { markers: old.markers.filter((m) => m.id !== markerId), total: Math.max(0, old.total - 1) }
          : old,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['post-deletions', initiativeId] }),
  });
  const dismissAllDeletions = useMutation({
    mutationFn: () => dismissAllPostDeletions(authFetch, initiativeId),
    onMutate: () => {
      queryClient.setQueryData<DeletionPage>(['post-deletions', initiativeId], { markers: [], total: 0 });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['post-deletions', initiativeId] }),
  });

  const [postLabel, setPostLabel] = useState<ChosenLabel>(null);
  // An update sends its text sealed with the group key, with its franking tag and the names it mentions,
  // its label sealed the same way (empty when there is none), and whether members are to be notified.
  const postUpdate = useMutation({
    mutationFn: async () =>
      createPost(authFetch, initiativeId, {
        type: 'update',
        ...(await feedMessageText(initiativeId, content.trim(), { author: sealingAuthor, withAttachment: MEDIA_UPLOADS_ENABLED && Boolean(updateImage || updatePdf) })),
        notify,
        ...(await labelBody(initiativeId, postLabel, sealingAuthor)),
        ...(MEDIA_UPLOADS_ENABLED && updateImage ? { image: { dataBase64: updateImage } } : {}),
        ...(MEDIA_UPLOADS_ENABLED && updatePdf ? { file: updatePdf } : {}),
      }),
    onSuccess: (post) => {
      setContent('');
      setNotify(false);
      setPostLabel(null);
      setUpdateImage(null);
      setUpdatePdf(null);
      setUpdateError('');
      void landOwnPost({ post, own: true });
    },
    onError: (err) => {
      setUpdateError(composerError(err, 'organizerFeed.errorGeneric'));
    },
  });

  const [replyTarget, setReplyTarget] = useState<Post | null>(null);
  useEffect(() => {
    revealPost(mode === 'reply' ? (replyTarget?.id ?? null) : null);
  }, [mode, replyTarget, revealPost]);

  const [replyContent, setReplyContent] = useState('');
  const [replyError, setReplyError] = useState('');
  const { ref: replyRef, insert: insertReplyEmoji } = useCursorInsert(replyContent, setReplyContent);
  const { isDismissed: replyAlertDismissed, dismiss: dismissReplyAlert } = useDismissedReplyAlerts(initiativeId);

  // A reply is sent the same way, with the post it answers.
  const postReply = useMutation({
    mutationFn: async () => {
      const replyToId = replyTarget!.id;
      return createPost(authFetch, initiativeId, {
        type: 'update',
        ...(await feedMessageText(initiativeId, replyContent.trim(), { author: sealingAuthor, replyToId })),
        ...(await labelBody(initiativeId, null, sealingAuthor, replyToId)),
        replyToId,
      });
    },
    onSuccess: (post) => {
      setReplyTarget(null);
      setReplyContent('');
      setReplyError('');
      setMode('update');
      void landOwnPost({ post, own: true });
    },
    onError: (err) => setReplyError(composerError(err, 'organizerFeed.errorGeneric')),
  });

  function startReply(post: Post) {
    setReplyTarget(post);
    setReplyContent('');
    setReplyError('');
    setMode('reply');
    setComposerOpen(true);
    requestAnimationFrame(() => {
      try {
        if (!anchored) {
          document.getElementById('feed-composer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } catch {
      }
      replyRef.current?.focus();
    });
  }
  function cancelReply() {
    setReplyTarget(null);
    setReplyContent('');
    setReplyError('');
    setMode('update');
  }

  function submitUpdate() {
    if (!content.trim()) return;
    postUpdate.mutate();
  }

  const [question, setQuestion] = useState('');
  const defaultOptions = (lng?: string) => [
    t('organizerPolls.optionDefaultYes', { lng }),
    t('organizerPolls.optionDefaultNo', { lng }),
  ];
  const [options, setOptions] = useState(() => defaultOptions());
  const issuesOptions = (lng?: string) => t('organizerPolls.issuesOptions', { lng, returnObjects: true }) as string[];
  const issuesQuestion = (lng?: string) => t('organizerPolls.issuesQuestion', { lng });
  const [seenLanguage, setSeenLanguage] = useState(i18n.language);
  if (i18n.language !== seenLanguage) {
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((o, i) => o === b[i]);
    if (same(options, defaultOptions(seenLanguage))) {
      setOptions(defaultOptions(i18n.language));
    } else if (same(options, issuesOptions(seenLanguage))) {
      setOptions(issuesOptions(i18n.language));
    }
    if (question === issuesQuestion(seenLanguage)) setQuestion(issuesQuestion(i18n.language));
    setSeenLanguage(i18n.language);
  }
  const [strikeVote, setStrikeVote] = useState(false);
  const [thresholdInput, setThresholdInput] = useState('');
  const [pollAnswers, setPollAnswers] = useState<PollAnswers>('one');
  const [maxChoices, setMaxChoices] = useState(3);
  function applyIssuesSurvey() {
    setStrikeVote(false);
    setQuestion(issuesQuestion());
    setOptions(issuesOptions());
    setPollAnswers('several');
    setMaxChoices(3);
  }
  function toggleStrikeVote(on: boolean) {
    setStrikeVote(on);
    if (!on) return;
    setPollAnswers('one');
    setOptions(defaultOptions());
    if (question === issuesQuestion()) setQuestion('');
  }
  const [closesAtInput, setClosesAtInput] = useState('');
  const [pollError, setPollError] = useState('');
  const closesAtPickerRef = useRef<DateTimePickerHandle>(null);

  // A poll sends its question and options sealed with the group key, its closing time, the kind of answer,
  // and for a strike vote the share of yes votes it needs.
  const createPoll = useMutation({
    mutationFn: async () =>
      createPost(authFetch, initiativeId, {
        type: 'poll',
        ...(await feedPollText(initiativeId, sealingAuthor, question.trim(), options.map((o) => o.trim()).filter(Boolean))),
        closesAt: closesAtInput ? new Date(closesAtInput).toISOString() : undefined,
        ...(strikeVote ? { threshold: Number(thresholdInput) } : {}),
        ...(!strikeVote && pollAnswers !== 'one' ? { answers: pollAnswers, ...(pollAnswers === 'several' ? { maxChoices } : {}) } : {}),
      }),
    onSuccess: (post) => {
      setQuestion('');
      setOptions(defaultOptions());
      setPollAnswers('one');
      setMaxChoices(3);
      setStrikeVote(false);
      setThresholdInput('');
      setClosesAtInput('');
      closesAtPickerRef.current?.reset();
      setPollError('');
      void landOwnPost({ post, toLog: true, goTo: true });
    },
    onError: (err) => {
      setPollError(composerError(err, 'organizerPolls.errorGeneric'));
    },
  });

  function submitPoll() {
    const cleanQuestion = question.trim();
    const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
    if (!cleanQuestion || cleanOptions.length < MIN_OPTIONS) {
      setPollError(t('organizerPolls.errorMissingFields'));
      return;
    }
    if (hasDuplicateOptions(cleanOptions)) {
      setPollError(t('organizerPolls.errorDuplicateOptions'));
      return;
    }
    if (strikeVote && !(/^\d{1,3}$/.test(thresholdInput.trim()) && Number(thresholdInput) >= 1 && Number(thresholdInput) <= 100)) {
      setPollError(t('organizerPolls.errorThreshold'));
      return;
    }
    if (!strikeVote && pollAnswers === 'several' && (maxChoices < 2 || maxChoices > cleanOptions.length)) {
      setPollError(t('organizerPolls.errorMaxChoices'));
      return;
    }
    if (closesAtPickerRef.current?.isIncomplete()) {
      setPollError(t('organizerPolls.errorClosesAtIncomplete'));
      return;
    }
    if (closesAtInput && new Date(closesAtInput).getTime() <= Date.now()) {
      setPollError(t('organizerPolls.errorClosesAtInPast'));
      return;
    }
    createPoll.mutate();
  }

  const isOwnPost = (post: Post) =>
    viewer.role === 'organizer'
      ?
        isSittingOrganizerPost(post)
      : isMine(post, viewer.handle);

  const myOwnUsername =
    myUsername
    ?? (() => {
      for (let i = posts.length - 1; i >= 0; i -= 1) {
        const p = posts[i];
        const name = p && isOwnPost(p) ? shownName(p.authorName, p.authorUsername, p.authorType === 'participant' ? (p.authorHandle ?? '') : null) : null;
        if (name) return name;
      }
      return null;
    })();
  const myHandle = viewer.handle ?? null;
  const namesMe = (post: Post) => namesHandle(post, myHandle);

  const mention = useMentionPicker({
    value: content,
    onChange: setContent,
    candidates: mentionCandidates(posts, myOwnUsername, leadNames),
    textareaRef: contentRef,
  });

  const feed = [...posts].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const openMarker = useOpenMarker(readAt, markerReady);
  const firstUnreadId =
    openMarker === null ? null : (feed.find((p) => p.createdAt > openMarker && !isOwnPost(p))?.id ?? null);

  const modeButtonClass = composerModeButtonClass;

  function renderRow(post: Post) {
    const author = formatPostAuthor(post, t);
    const own = isOwnPost(post);
    if (post.type === 'poll') {
      return (
        <PollMessage
          key={post.id}
          post={post}
          own={own}
          initiativeId={initiativeId}
          actions={<PostAdminActions initiativeId={initiativeId} post={post} isMuted={false} />}
          onReply={() => startReply(post)}
        />
      );
    }
    const agreeBar = <AgreeBar initiativeId={initiativeId} post={post} canEndorse canAgree={!own} />;
    const lifecycleBadge = post.strikeEvent ? (
      <EventBadge kind="strike" event={post.strikeEvent} />
    ) : post.meetingEvent ? (
      <EventBadge kind="meeting" event={post.meetingEvent} />
    ) : post.testEvent ? (
      <EventBadge kind="test" event={post.testEvent} />
    ) : null;
    if (lifecycleBadge) {
      const editableRecord = !post.automated && (post.strikeEvent !== null || post.meetingEvent !== null || (post.testEvent ?? null) !== null);
      if (editableRecord) {
        return (
          <OwnUpdateMessage
            key={post.id}
            initiativeId={initiativeId}
            post={post}
            author={author}
            kind={postKind(post)}
            badge={lifecycleBadge}
            meta={<EditedNote post={post} />}
            footer={
              <>
                <FinalTotalsLine post={post} />
                {agreeBar}
              </>
            }
            onReply={() => startReply(post)}
          />
        );
      }
      return (
        <MessageRow
          key={post.id}
          meta={<EditedNote post={post} />}
          kind={postKind(post)}
          author={author}
          avatar={post.authorAvatar}
          emblem={post.authorEmblem}
          authorHandle={post.authorHandle}
          timestamp={post.createdAt}
          own={own}
          badge={lifecycleBadge}
          footer={agreeBar}
          imageId={post.hasImage ? post.id : undefined}
          fileId={post.hasFile ? post.id : undefined}
          fileName={post.fileName}
          onReply={() => startReply(post)}
          postId={post.id}
          replyCount={post.replyCount}
          initiativeId={initiativeId}
        >
          <Linkify text={postDisplayText(post, t)} mentions={post.mentions} />
          <FinalTotalsLine post={post} />
        </MessageRow>
      );
    }
    if (post.automated) {
      return (
        <MessageRow
          key={post.id}
          kind={postKind(post)}
          author={author}
          avatar={post.authorAvatar}
          emblem={post.authorEmblem}
          authorHandle={post.authorHandle}
          timestamp={post.createdAt}
          automated
          own={own}
          meta={<EditedNote post={post} />}
          actions={
            <PostAdminActions initiativeId={initiativeId} post={post} isMuted={false} canMute={false} />
          }
          footer={agreeBar}
          imageId={post.hasImage ? post.id : undefined}
          fileId={post.hasFile ? post.id : undefined}
          fileName={post.fileName}
          onReply={() => startReply(post)}
          postId={post.id}
          replyCount={post.replyCount}
          initiativeId={initiativeId}
        >
          <AnnouncementText post={post} target={linkedPosts.get(post.id) ?? null} mentions={post.mentions} />
          {post.documentRef && <DocumentLinkButton documentRef={post.documentRef} audience={post.audience} onOpen={onOpenDocuments} />}
          {post.documentRef && <DocumentTitleSealNote documentRef={post.documentRef} audience={post.audience} writtenAt={post.createdAt} />}
        </MessageRow>
      );
    }
    if (own) {
      return (
        <OwnUpdateMessage
          key={post.id}
          kind={postKind(post)}
          initiativeId={initiativeId}
          post={post}
          author={author}
          meta={<EditedNote post={post} />}
          footer={agreeBar}
          onReply={() => startReply(post)}
        />
      );
    }
    const isMuted = post.authorHandle != null && mutedHandles.has(post.authorHandle);
    const badge = isMuted ? (
      <span className="text-[11px] text-muted border border-border rounded px-1.5 py-0.5 font-body">
        {t('organizerFeed.mutedBadge')}
      </span>
    ) : undefined;
    return (
      <MessageRow
        key={post.id}
        kind={postKind(post)}
        author={author}
        avatar={post.authorAvatar}
        emblem={post.authorEmblem}
        authorHandle={post.authorHandle}
        timestamp={post.createdAt}
        own={own}
        badge={badge}
        meta={<EditedNote post={post} />}
        actions={
          <>
            <WriteToAuthorAction handle={post.authorHandle} />
            <PostAdminActions
              initiativeId={initiativeId}
              post={post}
              isMuted={isMuted}
              canMute={post.authorType === 'participant' && !post.authorIsCoOrganizer}
            />
            {offersReport(post, reportingId) && <ReportAction postId={post.id} sealedContent={sealedTextOf(post)} reported={post.iReported} />}
          </>
        }
        footer={agreeBar}
        imageId={post.hasImage ? post.id : undefined}
        fileId={post.hasFile ? post.id : undefined}
        fileName={post.fileName}
        replyTo={post.replyTo}
        initiativeId={initiativeId}
        postId={post.id}
        replyCount={post.replyCount}
        replyAlert={
          ((viewer.role === 'organizer'
            ? post.replyTo != null && isSittingOrganizerPost(post.replyTo)
            : post.replyTo?.authorType === 'participant' && post.replyTo?.authorHandle === viewer.handle)
            || namesMe(post)) &&
          !replyAlertDismissed(post.id) &&
          !refs.coveredByNote(post.createdAt)
        }
        replyAlertKind={
          (viewer.role === 'organizer'
            ? post.replyTo != null && isSittingOrganizerPost(post.replyTo)
            : post.replyTo?.authorType === 'participant' && post.replyTo?.authorHandle === viewer.handle)
            ? 'reply'
            : 'mention'
        }
        onDismissReplyAlert={() => dismissReplyAlert(post.id)}
        onReply={() => startReply(post)}
      >
        <Linkify text={postDisplayText(post, t)} mentions={shownMentions(post)} />
        <PostSealNote initiativeId={initiativeId} post={post} />
      </MessageRow>
    );
  }

  // The feed itself: the messages, oldest first, and a note standing where a co-organizer deleted someone
  // else's post, naming the deleter by their sealed name or their handle.
  return (
    <AnchoredChat
      id="feed-log"
      className="flex flex-col gap-4 scroll-mt-4"
      notice={<ChatIdentityNotice initiativeId={initiativeId} />}
      search={
      <SearchPanel
        leading={<AnchorToggle />}
        label={t(feedChannel === 'room' ? 'search.roomPlaceholder' : 'search.feedPlaceholder')}
        fetchBatch={(query, cursor) =>
          searchInitiative(authFetch, initiativeId, { scope: feedChannel === 'room' ? 'room' : 'feed', query, cursor })
            .then((p) => (feedChannel === 'room' ? withSealedMatches(initiativeId, p, query, 'leads') : withSealedMatches(initiativeId, p, query)))
            .then((p) => toChatBatch(t, p))
        }
        onOpen={(match) => seek({ id: match.id, createdAt: match.createdAt })}
      />
      }
      bookmarks={<BookmarkBar bookmarks={bm.bookmarks} onJump={seek} seeking={seeking} missing={missing} />}
      log={
      <SeekPostContext.Provider value={seek}>
      <ChatLog
        bottomSlot={<ComposerBubble />}
        topNote={
          <ReferencesNote
            entries={refs.entries}
            total={refs.total}
            onJump={seek}
            onDismiss={refs.dismiss}
            dismissing={refs.dismissing}
            seeking={seeking}
          />
        }
        scrollKey={feed.length ? feed[feed.length - 1].id : 'empty'}
        onSeen={markerReady ? onRead : undefined}
        isEmpty={feed.length + (deletionsQuery.data?.markers.length ?? 0) === 0}
        emptyLabel={t('organizerFeed.empty')}
        itemCount={feed.length + (deletionsQuery.data?.markers.length ?? 0)}
        hasMore={hasMore}
        isLoadingOlder={isLoadingOlder}
        onLoadOlder={onLoadOlder}
        hasNewer={hasNewer}
        isLoadingNewer={isLoadingNewer}
        onLoadNewer={onLoadNewer}
        onJumpToNewest={onJumpToNewest}
        scrollToBottomSignal={postedNonce}
        initialScrollToSelector={firstUnreadId ? NEW_DIVIDER_SELECTOR : undefined}
      >
        {deletionsQuery.data && deletionsQuery.data.total > deletionsQuery.data.markers.length && (
          <div
            key="deletion-overflow"
            className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-muted"
          >
            <span>
              {t('feed.deletionsMore', {
                count: deletionsQuery.data.total - deletionsQuery.data.markers.length,
              })}
            </span>
            <button
              type="button"
              onClick={() => dismissAllDeletions.mutate()}
              disabled={dismissAllDeletions.isPending}
              className="bg-transparent border-none text-teal text-[11px] cursor-pointer px-0 disabled:opacity-50"
            >
              {t('feed.deletionsDismissAll')}
            </button>
          </div>
        )}
        {mergeDeletions(feed, deletionsQuery.data?.markers).map((item) => {
          if (item.kind === 'deletion') {
            return (
              <DeletedPostNote
                key={`deletion-${item.marker.id}`}
                deletedByName={item.marker.deletedByName}
                deletedBy={item.marker.deletedBy}
                deletedByHandle={item.marker.deletedByHandle}
                audience={item.marker.audience}
                onDismiss={() => dismissDeletion.mutate(item.marker.id)}
              />
            );
          }
          const post = item.post;
          const row = (
            <BookmarkablePost
              key={post.id}
              postId={post.id}
              viewerRole="organizer"
              canShare
              bookmarks={bm.forPostAll(post.id)}
              onSave={(name, scope, highPriority) => bm.save.mutate({ postId: post.id, name, scope, highPriority })}
              onRemove={(scope) => bm.remove.mutate({ postId: post.id, scope })}
              pending={bm.save.isPending || bm.remove.isPending}
            >
              {renderRow(post)}
            </BookmarkablePost>
          );
          return post.id === firstUnreadId ? (
            <Fragment key={post.id}>
              <NewMessagesDivider />
              {row}
            </Fragment>
          ) : (
            row
          );
        })}
      </ChatLog>
      </SeekPostContext.Provider>
      }
      composer={
      <Card id="feed-composer" className="relative">
        <span className="pointer-events-none absolute -left-2 -top-3 z-10">
          <PenGlyph className="h-36 w-auto" />
        </span>
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <span className="font-body text-muted text-xs tracking-[0.4px] uppercase mr-1 pl-4.5">
            {t('organizerFeed.composerHeading')}
          </span>
          <button type="button" aria-pressed={mode === 'update'} onClick={() => setMode('update')} className={modeButtonClass(mode === 'update')}>
            {t('organizerFeed.modeUpdate')}
          </button>
          <button type="button" aria-pressed={mode === 'poll'} onClick={() => setMode('poll')} className={modeButtonClass(mode === 'poll')}>
            {t('organizerFeed.modePoll')}
          </button>
          <button type="button" aria-pressed={mode === 'meeting'} onClick={() => setMode('meeting')} className={modeButtonClass(mode === 'meeting')}>
            {t('organizerFeed.modeMeeting')}
          </button>
          {(!testRunning || mode === 'test') && (
            <button type="button" aria-pressed={mode === 'test'} onClick={() => setMode('test')} className={modeButtonClass(mode === 'test')}>
              {t('majorityTest.mode')}
            </button>
          )}
          <button type="button" aria-pressed={mode === 'strike'} onClick={() => setMode('strike')} className={modeButtonClass(mode === 'strike')}>
            {t('organizerFeed.modeStrike')}
          </button>
          {replyTarget && (
            <button type="button" aria-pressed={mode === 'reply'} onClick={() => setMode('reply')} className={modeButtonClass(mode === 'reply')}>
              {t('organizerFeed.modeReply')}
            </button>
          )}
        </div>

        {mode === 'reply' && replyTarget && (
          <>
            <div className="flex items-start gap-2 mb-3 rounded-md border border-teal/40 bg-teal/10 px-3 py-2 text-[13px]">
              <Mark name="replyArrow" className="h-5 w-auto shrink-0 mt-0.5" fill="var(--color-teal)" />
              <div className="min-w-0 flex-1">
                <div className="text-muted text-[11px]">{t('organizerFeed.replyingTo', { author: formatPostAuthor(replyTarget, t) })}</div>
                <div className="truncate text-text">{replyTarget.type === 'poll' ? (pollShown(replyTarget, t).question ?? '') : postDisplayText(replyTarget, t)}</div>
              </div>
              <button
                type="button"
                onClick={cancelReply}
                aria-label={t('organizerFeed.cancelReply')}
                className="mark-lift shrink-0 text-muted hover:text-text cursor-pointer bg-transparent border-0 p-0"
              >
                <Mark name="close" className="h-4 w-auto shrink-0" />
              </button>
            </div>
            <Field label={t('organizerFeed.replyLabel')} htmlFor="feed-reply">
              <textarea
                ref={replyRef}
                id="feed-reply"
                maxLength={TEXT_LIMITS.post}
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
                rows={2}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                placeholder={t('organizerFeed.replyPlaceholder')}
              />
            </Field>
            {replyError && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {replyError}
              </div>
            )}
            <div className="flex items-center gap-3">
              <EmojiPickerButton onSelect={insertReplyEmoji} disabled={postReply.isPending} />
              <Button onClick={() => { if (replyContent.trim()) postReply.mutate(); }} disabled={postReply.isPending || !replyContent.trim()}>
                {postReply.isPending ? t('organizerFeed.submitReplyCtaBusy') : t('organizerFeed.submitReplyCta')}
              </Button>
            </div>
          </>
        )}

        {mode === 'update' && (
          <>
            <Field label={t('organizerFeed.composeLabel')} htmlFor="feed-content" labelClassName="pl-4.5">
              <div className="relative">
                {mention.open && (
                  <MentionList matches={mention.matches} highlight={mention.highlight} onChoose={mention.choose} />
                )}
                <textarea
                  ref={contentRef}
                  id="feed-content"
                  maxLength={TEXT_LIMITS.post}
                  value={content}
                  onChange={(e) => mention.handleChange(e.target.value, e.target.selectionStart)}
                  onKeyDown={(e) => {
                    mention.onKeyDown(e);
                  }}
                  onBlur={mention.close}
                  rows={2}
                  className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                  placeholder={t('organizerFeed.composePlaceholder')}
                />
              </div>
            </Field>
            {updateError && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {updateError}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <EmojiPickerButton onSelect={insertContentEmoji} disabled={postUpdate.isPending} />
              {MEDIA_UPLOADS_ENABLED && (
                <>
                  <PhotoAttachField value={updateImage} onChange={setUpdateImage} />
                  <PdfAttachField value={updatePdf} onChange={setUpdatePdf} />
                </>
              )}
              <Button onClick={submitUpdate} disabled={postUpdate.isPending}>
                {postUpdate.isPending ? t('organizerFeed.submitCtaBusy') : t('organizerFeed.submitCta')}
              </Button>
              <label className="flex min-w-0 flex-1 items-start gap-2 text-muted text-[13px]">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={notify}
                  onChange={(e) => setNotify(e.target.checked)}
                />
                <span className="min-w-0">{t('organizerFeed.notifyLabel')}</span>
              </label>
            </div>
            <PostLabelChoice value={postLabel} onChange={setPostLabel} />
          </>
        )}

        {mode === 'poll' && (
          <>
            <label className="flex items-start gap-2 text-[13px] mb-3 pl-4.5">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={strikeVote}
                onChange={(e) => toggleStrikeVote(e.target.checked)}
              />
              <span>{t('organizerPolls.strikeVoteLabel')}</span>
            </label>
            {!strikeVote && (
              <div className="mb-3 pl-4.5">
                <button
                  type="button"
                  onClick={applyIssuesSurvey}
                  className="bg-transparent border-none p-0 text-teal text-xs underline underline-offset-2 cursor-pointer"
                >
                  {t('organizerPolls.issuesTemplateCta')}
                </button>
                <p className="text-muted text-[11px] mt-0.5">{t('organizerPolls.issuesTemplateHint')}</p>
              </div>
            )}
            <Field label={t('organizerPolls.questionLabel')} htmlFor="poll-question" labelClassName="pl-4.5">
              <TextInput
                id="poll-question"
                maxLength={TEXT_LIMITS.question}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={strikeVote ? t('organizerPolls.strikeVotePlaceholder') : t('organizerPolls.questionPlaceholder')}
              />
            </Field>
            <fieldset className="mb-4 border-0 p-0">
              <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
                {t('organizerPolls.optionsLabel')}
              </legend>
              <div className="space-y-2 mb-2">
                {options.map((option, i) => (
                  <TextInput
                    key={i}
                    aria-label={t('organizerPolls.optionAriaLabel', { index: i + 1 })}
                    value={option}
                    maxLength={TEXT_LIMITS.option}
                    readOnly={strikeVote}
                    onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))}
                  />
                ))}
              </div>
              {!strikeVote && (
                <button
                  type="button"
                  onClick={() => setOptions([...options, ''])}
                  className="bg-transparent border-none text-teal text-xs cursor-pointer"
                >
                  {t('organizerPolls.addOptionCta')}
                </button>
              )}
            </fieldset>
            {!strikeVote && (
              <PollAnswersField
                idPrefix="poll"
                answers={pollAnswers}
                maxChoices={maxChoices}
                optionCount={options.filter((o) => o.trim()).length}
                onChange={(next) => {
                  setPollAnswers(next.answers);
                  setMaxChoices(next.maxChoices);
                }}
              />
            )}
            {strikeVote && (
              <>
                <Field label={t('organizerPolls.thresholdLabel')} htmlFor="poll-threshold" labelClassName="pl-4.5">
                  <TextInput
                    id="poll-threshold"
                    inputMode="numeric"
                    className="max-w-[8rem]"
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                  />
                </Field>
                <p className="text-muted text-[11px] -mt-2 mb-2">{t('organizerPolls.thresholdHint')}</p>
                <p role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-3 py-2 mb-4 text-[12px]">
                  {t('organizerPolls.strikeVoteNotice')}
                </p>
              </>
            )}
            <DateTimePicker
              ref={closesAtPickerRef}
              idPrefix="poll-closes-at"
              legend={t('organizerPolls.closesAtLabel')}
              onChange={setClosesAtInput}
            />
            <p className="text-muted text-[11px] mb-2">{t('organizerPolls.closesAtHint')}</p>
            <p className="text-muted text-[11px] mb-4">{t('organizerPolls.notifyNote')}</p>
            {pollError && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {pollError}
              </div>
            )}
            <Button onClick={submitPoll} disabled={createPoll.isPending}>
              {createPoll.isPending ? t('organizerPolls.submitCtaBusy') : t('organizerPolls.submitCta')}
            </Button>
          </>
        )}

        {mode === 'strike' && (
          <StrikeScheduleForm
            initiativeId={initiativeId}
            strikeDate={strikeDate}
            checkinActive={checkinActive}
            hasExistingUnion={hasExistingUnion}
            composerError={composerError}
            onScheduled={() => void landOwnPost({ toLog: true, announcement: 'strike' })}
          />
        )}

        {mode === 'test' && <MajorityTestComposer initiativeId={initiativeId} composerError={composerError} onStarted={(post) => void landOwnPost({ post, toLog: true, announcement: 'test' })} />}

        {mode === 'meeting' && <MeetingScheduleForm initiativeId={initiativeId} meetingDate={meetingDate} composerError={composerError} onScheduled={() => void landOwnPost({ toLog: true, announcement: 'meeting' })} />}
      </Card>
      }
    />
  );
}

// A poll in this feed: the question and options opened here, and counts only as far as the server sends
// them. Voting sends the reader's answer.
function PollMessage({ post: stored, actions, own = false, onReply, initiativeId }: { post: Post; actions?: ReactNode; own?: boolean; onReply?: () => void; initiativeId: string }) {
  const { t } = useTranslation();
  useOpenedTexts();
  useOpenedNames();
  const opened = pollShown(stored, t);
  const post = opened.tally ? { ...opened, tally: shownTally(opened) } : opened;
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const refreshCounts = useCountsRefresh(initiativeId);
  const { data: summary } = useQuery({ queryKey: ['initiative', initiativeId], queryFn: () => getInitiative(initiativeId, authFetch) });
  const tally = post.tally ?? [];
  const totalResponses = respondedCount(post);
  const resultsVisible = post.closesAt != null && new Date(post.closesAt).getTime() <= Date.now();
  const optionCounts = (post.options ?? []).map((o, i) => tallyAt(tally, i, o)?.count ?? 0);
  const workforceSize = useWorkforceSize(initiativeId);

  const respond = useMutation({
    mutationFn: (answer: PollAnswer) => submitPollResponse(authFetch, post.id, answer),
    onSuccess: (_data, answer) => {
      const key = postsQueryKey(initiativeId, channelForAudience(post.audience));
      noteVoteChanged(stored, withOwnAnswer(stored, answer));
      queryClient.setQueryData<Post[]>(key, (old) => old?.map((p) => (p.id === post.id ? withOwnAnswer(p, answer) : p)));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const badge = resultsVisible ? (
    <span className="text-xs text-muted border border-border px-1.5 py-0.5 rounded">{t('organizerPolls.pollClosedBadge')}</span>
  ) : undefined;

  return (
    <MessageRow kind="poll" pollClosed={resultsVisible} author={formatPostAuthor(post, t)} avatar={post.authorAvatar} emblem={post.authorEmblem} authorHandle={post.authorHandle} timestamp={post.createdAt} own={own} badge={badge} meta={<EditedNote post={post} />} actions={actions} onReply={onReply} imageId={post.hasImage ? post.id : undefined} postId={post.id} replyCount={post.replyCount} initiativeId={initiativeId}>
      <div className="contents sm:grid sm:grid-cols-2 sm:gap-4 sm:items-start">
        <div>
          <div className="text-[16px] font-semibold mb-1">{post.question}</div>
          <StrikeVoteLines post={post} tally={resultsVisible && post.tally ? optionCounts : null} />
          {post.tally && (
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <div className="text-muted text-[13px]">
                {workforceSize
                  ? t('workforce.pollResponses', { count: totalResponses, size: workforceSize })
                  : t('organizerPolls.responseCount', { count: totalResponses })}
              </div>
              {!resultsVisible && <NextUpdate nextMarkInMs={summary?.nextMarkInMs} onMark={refreshCounts} />}
            </div>
          )}
          {post.closesAt != null && (
            <div className="text-muted text-[13px]">
              {resultsVisible
                ? t('organizerPolls.resultsVisibleNote')
                : t('organizerPolls.closesAtNote', { date: formatDateTime(post.closesAt) })}
            </div>
          )}
          {!resultsVisible && (
            <div className="mt-3">
              <PollAnswerControls post={post} pending={respond.isPending} onAnswer={(answer) => respond.mutate(answer)} />
            </div>
          )}
        </div>
        <div className="mt-4 sm:mt-0">
          {post.tally ? (
            <PollResults post={post} initiativeId={initiativeId} />
          ) : (
            <div className="text-muted text-[13px]">{t('participantFeed.resultsPrivate')}</div>
          )}
        </div>
      </div>
      <PostSealNote initiativeId={initiativeId} post={post} />
    </MessageRow>
  );
}
