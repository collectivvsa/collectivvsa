// A chat window: the general feed on a member's dashboard, and the organizers' room and the Verified chat
// on both dashboards, with messages, replies, polls, agreeing, bookmarks, reports and search.
import { pollShown } from '../feed/sealedPoll';
import { tallyAt } from '../feed/pollPositions';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from '../../components/ui';
import { PenGlyph } from '../../components/PenGlyph';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { createPost, createRoomPost, createVerifiedPost, submitPollResponse, type PollAnswer } from '../../api/posts';
import { VerifiedPollForm } from '../verified/VerifiedPollForm';
import { getVerifiedEvents, verifiedEventsKey } from '../../api/verifiedEvents';
import { getInitiative } from '../../api/initiatives';
import { MeetingScheduleForm, StrikeScheduleForm } from '../organizer/EventScheduleForms';
import { PostAdminActions } from '../organizer/PostAdminActions';
import { MajorityTestComposer } from '../majorityTest/MajorityTestComposer';
import { prependPostIfNew, postsQueryKey } from '../../api/postsCache';
import { useFeedChannel } from '../feed/feedChannel';
import { ReferencesNote } from '../feed/ReferencesNote';
import { useLeadNames } from '../feed/useLeadNames';
import { MentionList, mentionCandidates, useMentionPicker } from '../feed/useMentionPicker';
import { useReferences } from '../feed/useReferences';
import type { Post } from '../../api/types';
import { ChatLog } from '../feed/ChatLog';
import { ChatIdentityNotice } from '../feed/ChatIdentityNotice';
import { AnchoredChat } from '../chat/AnchoredChat';
import { useAnchor } from '../chat/anchorMode';
import { AnchorToggle } from '../chat/AnchorToggle';
import { ComposerBubble } from '../chat/ComposerBubble';
import { composerErrorMessage, isPauseRefusal } from '../feed/composerError';
import { offersReport, ReportAction, sealedTextOf, useReportingPostId } from '../feed/ReportAction';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../feed/NewMessagesDivider';
import { MessageRow } from '../feed/MessageRow';
import { EditedNote } from '../feed/EditedNote';
import { useBookmarks } from '../feed/useBookmarks';
import { BookmarkablePost } from '../feed/BookmarkablePost';
import { BookmarkBar } from '../feed/BookmarkBar';
import { SeekPostContext, useSeekPost } from '../feed/useSeekPost';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { withSealedMatches } from '../search/sealedMatches';
import { feedMessageText, roomMeetingBody, roomMessageText, TEXT_LIMITS, verifiedMessageText, writerAuthor } from '../feed/sealedComposer';
import { DocumentTitleSealNote, PostSealNote } from '../e2ee/PostSealNote';
import { searchInitiative } from '../../api/search';
import { useOpenMarker } from '../feed/openMarker';
import { OwnUpdateMessage } from '../feed/OwnUpdateMessage';
import { postKind } from '../feed/postKind';
import { useDismissedReplyAlerts } from '../feed/useDismissedReplyAlerts';
import { AgreeBar } from '../feed/AgreeBar';
import { PhotoAttachField } from '../feed/PhotoAttachField';
import { PdfAttachField } from '../feed/PdfAttachField';
import type { PdfAttachment } from '../feed/fileAttach';
import { MEDIA_UPLOADS_ENABLED } from '../../config/features';
import { MeetingForm, type MeetingDraft } from '../teamThread/MeetingForm';
import { composerModeButtonClass } from '../chat/composerModes';
import { RoomMeetingCard } from '../feed/RoomMeetingCard';
import { EventBadge } from '../feed/EventBadge';
import { PollResults } from '../feed/PollResults';
import { PollAnswerControls, respondedCount, withOwnAnswer } from '../feed/PollAnswerControls';
import { formatPostAuthor } from '../feed/formatAuthor';
import { postDisplayText } from '../feed/automatedAnnouncement';
import { Linkify } from '../../components/Linkify';
import { AnnouncementText, linkedAnnouncements, useAnnouncementLinks, type AnnouncementTarget, type EventKind } from '../feed/announcementLinks';
import { useAnnouncementLanding } from '../feed/announcementLanding';
import { DocumentLinkButton } from '../documents/DocumentLinkButton';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import { labelBody, PostLabelChoice, type ChosenLabel } from '../feed/PostLabelChoice';
import { StrikeVoteLines } from '../feed/StrikeVoteLines';
import { FinalTotalsLine } from '../feed/FinalTotalsLine';
import { useWorkforceSize } from '../workforce/useWorkforceSize';
import { formatDateTime } from '../../i18n/dates';
import { shownMentions, useOpenedNames } from '../../crypto/openedNames';
import { answersMe, isMine, namesMe } from '../feed/byHandle';

const COUNTDOWN_TICK_MS = 5_000;

function formatCloseTime(iso: string): string {
  return formatDateTime(iso, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function Feed({
  initiativeId,
  posts,
  canPost,
  postingLimit = null,
  myUsername,
  myHandle = null,
  isOwnPost,
  canShare = false,
  canPoll = false,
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
  canPost: boolean;
  postingLimit?: { blocked: boolean; text: string } | null;
  myUsername: string | null;
  myHandle?: string | null;
  isOwnPost?: (post: Post) => boolean;
  canPoll?: boolean;
  canShare?: boolean;
  onOpenDocuments?: (documentId: string) => void;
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
  const { t } = useTranslation();
  useOpenedTexts();
  const reportingId = useReportingPostId();
  useOpenedNames();
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const roomAuthor = writerAuthor(session?.role === 'organizer' ? { role: 'organizer' } : { role: 'member', handle: myHandle });
  const bm = useBookmarks(initiativeId);
  const refs = useReferences(initiativeId, channel);
  const announcementLinks = useAnnouncementLinks();
  const presentCards = announcementLinks?.present;
  const linkedPosts = useMemo(
    () => (presentCards ? linkedAnnouncements(posts, presentCards, !hasNewer) : new Map<string, AnnouncementTarget>()),
    [posts, presentCards, hasNewer],
  );
  const leadNames = useLeadNames(initiativeId);
  const { seek, seeking, missing } = useSeekPost({ onLoadOlder, hasMore, loadAround });
  const landing = useAnnouncementLanding({ posts, seek });
  useEffect(() => {
    if (!seekRequest) return;
    seek({ id: seekRequest.id, createdAt: seekRequest.createdAt });
    onSeekDone?.(seekRequest.nonce);
  }, [seekRequest?.nonce]);
  const [message, setMessage] = useState('');
  const [postLabel, setPostLabel] = useState<ChosenLabel>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfAttachment | null>(null);
  const [composerError, setComposerError] = useState('');
  const [replyTarget, setReplyTarget] = useState<Post | null>(null);

  const { setComposerOpen, revealPost, anchored } = useAnchor();
  useEffect(() => {
    revealPost(replyTarget?.id ?? null);
  }, [replyTarget, revealPost]);
  const [postedNonce, setPostedNonce] = useState(0);
  const landOwnPost = async (post: Post | null, postChannel: typeof channel) => {
    try {
      if (hasNewer && onJumpToNewest) await onJumpToNewest();
      else if (!post) await queryClient.invalidateQueries({ queryKey: postsQueryKey(initiativeId, postChannel) });
    } catch {
    }
    if (post) prependPostIfNew(queryClient, initiativeId, post, postChannel);
    setPostedNonce((n) => n + 1);
  };
  useEffect(() => {
    if (postedNonce > 0 && anchored) setComposerOpen(false);
  }, [postedNonce, anchored, setComposerOpen]);
  const { ref: messageRef, insert: insertEmoji } = useCursorInsert(message, setMessage);
  const mention = useMentionPicker({
    value: message,
    onChange: setMessage,
    candidates: mentionCandidates(posts, myUsername, leadNames),
    textareaRef: messageRef,
  });
  // Which reply and mention marks were dismissed is kept only in this browser's local storage.
  const { isDismissed: replyAlertDismissed, dismiss: dismissReplyAlert } = useDismissedReplyAlerts(initiativeId);

  const feed = [...posts].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  // The New line uses the reader's read marker from the server, which moves forward only as messages are
  // seen on screen. Own messages are told by handle, never by name.
  const isOwn = (p: Post) => (isOwnPost ? isOwnPost(p) : isMine(p, myHandle));
  const openMarker = useOpenMarker(readAt, markerReady);
  const firstUnreadId =
    openMarker === null ? null : (feed.find((p) => p.createdAt > openMarker && !isOwn(p))?.id ?? null);

  // A message is sealed on this device before it is sent: with the group key in the general feed, the room
  // key in the organizers' room, and the Verified chat key there. A general-feed message's label is sealed
  // with it.
  const send = useMutation({
    mutationFn: () =>
      channel === 'room'
        ? (async () =>
          createRoomPost(authFetch, initiativeId, {
            ...(await roomMessageText(initiativeId, message.trim(), { author: roomAuthor, replyToId: replyTarget?.id })),
            ...(replyTarget ? { replyToId: replyTarget.id } : {}),
          }))()
        : channel === 'verified'
          ? (async () =>
            createVerifiedPost(authFetch, initiativeId, {
              type: 'update',
              ...(await verifiedMessageText(initiativeId, message.trim(), { author: roomAuthor, replyToId: replyTarget?.id })),
              ...(replyTarget ? { replyToId: replyTarget.id } : {}),
            }))()
          : (async () =>
            createPost(authFetch, initiativeId, {
            type: 'update',
            ...(await feedMessageText(initiativeId, message.trim(), {
              author: writerAuthor({ role: 'member', handle: myHandle }),
              replyToId: replyTarget?.id,
              withAttachment: MEDIA_UPLOADS_ENABLED && Boolean(imageBase64 || pdf),
            })),
            ...(replyTarget ? { replyToId: replyTarget.id } : {}),
            ...(await labelBody(initiativeId, postLabel, writerAuthor({ role: 'member', handle: myHandle }), replyTarget?.id)),
            ...(MEDIA_UPLOADS_ENABLED && imageBase64 ? { image: { dataBase64: imageBase64 } } : {}),
            ...(MEDIA_UPLOADS_ENABLED && pdf ? { file: pdf } : {}),
          }))(),
    onSuccess: (post) => {
      setMessage('');
      setPostLabel(null);
      setImageBase64(null);
      setPdf(null);
      setComposerError('');
      setReplyTarget(null);
      void landOwnPost(post, channel);
      landing.land(null, post, true);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'chat_disabled') {
        setComposerError(t('participantChat.mutedError'));
        void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
      } else {
        if (isPauseRefusal(err)) void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
        setComposerError(composerErrorMessage(t, err, 'participantFeed.errorGeneric'));
      }
    },
  });

  const showRoomModes = channel === 'room';
  const showVerifiedModes = channel === 'verified' && canPoll;
  const [verifiedMode, setVerifiedMode] = useState<'message' | 'poll' | 'meeting' | 'test' | 'strike'>('message');
  const verifiedSlots = useQuery({
    queryKey: verifiedEventsKey(initiativeId),
    queryFn: () => getVerifiedEvents(authFetch, initiativeId),
    enabled: showVerifiedModes,
  });
  const verifiedTestRunning = Boolean(verifiedSlots.data?.test);
  const summary = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, authFetch),
    enabled: showVerifiedModes,
  });
  const eventError = (err: unknown, genericKey: string) => composerErrorMessage(t, err, genericKey);
  const { arm: armLanding } = landing;
  useEffect(() => {
    if (verifiedMode === 'meeting' || verifiedMode === 'test' || verifiedMode === 'strike') armLanding();
  }, [verifiedMode, armLanding]);
  const backToMessage = (kind: EventKind) => () => {
    setVerifiedMode('message');
    void landOwnPost(null, 'verified');
    landing.land(kind);
  };
  const [roomMode, setRoomMode] = useState<'message' | 'meeting'>('message');
  const [roomMeetingError, setRoomMeetingError] = useState('');
  const sendRoomMeeting = useMutation({
    mutationFn: (draft: MeetingDraft) =>
      (async () =>
        createRoomPost(
          authFetch,
          initiativeId,
          await roomMeetingBody(initiativeId, { note: draft.note ?? '', at: draft.at, mode: draft.mode, where: draft.where }, roomAuthor),
        ))(),
    onSuccess: (post) => {
      setRoomMode('message');
      setRoomMeetingError('');
      void landOwnPost(post, 'room');
      landing.land(null, post);
    },
    onError: (err) => setRoomMeetingError(composerErrorMessage(t, err, 'participantFeed.errorGeneric')),
  });

  function submit() {
    if (!message.trim()) return;
    send.mutate();
  }

  function startReply(post: Post) {
    setReplyTarget(post);
    setComposerOpen(true);
    setComposerError('');
    requestAnimationFrame(() => {
      if (!anchored) messageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      messageRef.current?.focus();
    });
  }
  const replyProps = (post: Post) => (canPost ? { onReply: () => startReply(post) } : {});

  function renderRow(post: Post) {
    const author = formatPostAuthor(post, t);
    if (post.type === 'update') {
      const mine = isOwn(post);
      const agreeBar = (
        <AgreeBar initiativeId={initiativeId} post={post} canAgree={canPost && !mine} />
      );
      if (mine && canPost && !post.automated) {
        return (
          <OwnUpdateMessage
            key={post.id}
            kind={postKind(post)}
            initiativeId={initiativeId}
            post={post}
            author={author}
            footer={
              <>
                {post.roomMeeting && <RoomMeetingCard initiativeId={initiativeId} post={post} meeting={post.roomMeeting} />}
                {agreeBar}
              </>
            }
            {...replyProps(post)}
          />
        );
      }
      return (
        <MessageRow
          key={post.id}
          own={mine}
          actions={
            post.automated
              ? canShare ? <PostAdminActions initiativeId={initiativeId} post={post} isMuted={false} canMute={false} /> : undefined
              : mine || !offersReport(post, reportingId) ? undefined : <ReportAction postId={post.id} sealedContent={sealedTextOf(post)} reported={post.iReported} />
          }
          kind={postKind(post)}
          author={author}
          avatar={post.authorAvatar}
          emblem={post.authorEmblem}
          authorHandle={post.authorHandle}
          timestamp={post.createdAt}
          automated={post.automated}
          badge={
            post.strikeEvent ? (
              <EventBadge kind="strike" event={post.strikeEvent} />
            ) : post.meetingEvent ? (
              <EventBadge kind="meeting" event={post.meetingEvent} />
            ) : post.testEvent ? (
              <EventBadge kind="test" event={post.testEvent} />
            ) : undefined
          }
          meta={
            <EditedNote post={post} />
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
            !mine &&
            myHandle != null &&
            (answersMe(post, myHandle) || namesMe(post, myHandle)) &&
            !replyAlertDismissed(post.id) &&
            !refs.coveredByNote(post.createdAt)
          }
          replyAlertKind={
            answersMe(post, myHandle) ? 'reply' : 'mention'
          }
          onDismissReplyAlert={() => dismissReplyAlert(post.id)}
          {...replyProps(post)}
        >
          {post.automated ? (
            <AnnouncementText post={post} target={linkedPosts.get(post.id) ?? null} mentions={shownMentions(post)} />
          ) : (
            <Linkify text={postDisplayText(post, t)} mentions={shownMentions(post)} />
          )}
          <PostSealNote initiativeId={initiativeId} post={post} />
          {post.roomMeeting && <RoomMeetingCard initiativeId={initiativeId} post={post} meeting={post.roomMeeting} />}
          <FinalTotalsLine post={post} />
          {post.documentRef && <DocumentLinkButton documentRef={post.documentRef} audience={post.audience} onOpen={onOpenDocuments} />}
          {post.documentRef && <DocumentTitleSealNote documentRef={post.documentRef} audience={post.audience} writtenAt={post.createdAt} />}
        </MessageRow>
      );
    }
    return (
      <PollMessage
        key={post.id}
        initiativeId={initiativeId}
        post={post}
        actions={offersReport(post, reportingId) ? <ReportAction postId={post.id} sealedContent={sealedTextOf(post)} reported={post.iReported} /> : undefined}
        {...replyProps(post)}
      />
    );
  }

  // Search sends the query to the server, which matches what it can read and returns sealed messages as
  // stored. They are opened and matched on this device.
  return (
    <AnchoredChat
      className="flex flex-col gap-4"
      notice={<ChatIdentityNotice initiativeId={initiativeId} />}
      search={
      <SearchPanel
        leading={<AnchorToggle />}
        label={t(channel === 'room' ? 'search.roomPlaceholder' : channel === 'verified' ? 'verifiedChat.searchPlaceholder' : 'search.feedPlaceholder')}
        fetchBatch={(query, cursor) =>
          searchInitiative(authFetch, initiativeId, { scope: channel, query, cursor })
            .then((p) => withSealedMatches(initiativeId, p, query, channel === 'feed' ? 'all' : channel === 'room' ? 'leads' : 'verified'))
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
        isEmpty={feed.length === 0}
        emptyLabel={channel === 'room' ? t('organizerRoom.empty') : channel === 'verified' ? t('verifiedChat.empty') : t('participantFeed.empty')}
        itemCount={feed.length}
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
        {feed.map((post) => {
          const row = (
            <BookmarkablePost
              key={post.id}
              postId={post.id}
              viewerRole="participant"
              canShare={canShare}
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
      postingLimit?.blocked ? (
        <Card>
          <p role="status" className="text-muted text-sm">
            {postingLimit.text}
          </p>
        </Card>
      ) : canPost ? (
        <Card className="relative">
          {postingLimit && <p role="note" className="text-muted text-[12px] leading-snug mb-2">{postingLimit.text}</p>}
          <span className="pointer-events-none absolute -left-2 -top-3 z-10">
            <PenGlyph className="h-36 w-auto" />
          </span>
          {showRoomModes && (
            <div className="flex items-center gap-2 mb-3 flex-wrap pl-4.5">
              <button type="button" aria-pressed={roomMode === 'message'} onClick={() => setRoomMode('message')} className={composerModeButtonClass(roomMode === 'message')}>
                {t('feed.categoryMessage')}
              </button>
              <button type="button" aria-pressed={roomMode === 'meeting'} onClick={() => setRoomMode('meeting')} className={composerModeButtonClass(roomMode === 'meeting')}>
                {t('organizerFeed.modeMeeting')}
              </button>
            </div>
          )}
          {showVerifiedModes && (
            <div className="flex items-center gap-2 mb-3 flex-wrap pl-4.5">
              <button type="button" aria-pressed={verifiedMode === 'message'} onClick={() => setVerifiedMode('message')} className={composerModeButtonClass(verifiedMode === 'message')}>
                {t('feed.categoryMessage')}
              </button>
              <button type="button" aria-pressed={verifiedMode === 'poll'} onClick={() => setVerifiedMode('poll')} className={composerModeButtonClass(verifiedMode === 'poll')}>
                {t('organizerFeed.modePoll')}
              </button>
              <button type="button" aria-pressed={verifiedMode === 'meeting'} onClick={() => setVerifiedMode('meeting')} className={composerModeButtonClass(verifiedMode === 'meeting')}>
                {t('organizerFeed.modeMeeting')}
              </button>
              {(!verifiedTestRunning || verifiedMode === 'test') && (
                <button type="button" aria-pressed={verifiedMode === 'test'} onClick={() => setVerifiedMode('test')} className={composerModeButtonClass(verifiedMode === 'test')}>
                  {t('majorityTest.mode')}
                </button>
              )}
              <button type="button" aria-pressed={verifiedMode === 'strike'} onClick={() => setVerifiedMode('strike')} className={composerModeButtonClass(verifiedMode === 'strike')}>
                {t('organizerFeed.modeStrike')}
              </button>
            </div>
          )}
          {showVerifiedModes && verifiedMode === 'poll' ? (
            <VerifiedPollForm
              initiativeId={initiativeId}
              author={roomAuthor}
              onPosted={(post) => {
                setVerifiedMode('message');
                void landOwnPost(post, 'verified');
                landing.land(null, post);
              }}
            />
          ) : showVerifiedModes && verifiedMode === 'meeting' ? (
            <MeetingScheduleForm initiativeId={initiativeId} verifiedOnly composerError={eventError} onScheduled={backToMessage('meeting')} />
          ) : showVerifiedModes && verifiedMode === 'test' ? (
            <MajorityTestComposer initiativeId={initiativeId} verifiedOnly composerError={eventError} onStarted={backToMessage('test')} />
          ) : showVerifiedModes && verifiedMode === 'strike' ? (
            <StrikeScheduleForm
              initiativeId={initiativeId}
              verifiedOnly
              hasExistingUnion={summary.data?.hasExistingUnion ?? false}
              composerError={eventError}
              onScheduled={backToMessage('strike')}
            />
          ) : showRoomModes && roomMode === 'meeting' ? (
            <MeetingForm onSend={(draft) => sendRoomMeeting.mutateAsync(draft)} busy={sendRoomMeeting.isPending} error={roomMeetingError} />
          ) : (
          <>
          {replyTarget && (
            <div className="flex items-start gap-2 mb-3 rounded-md border border-teal/40 bg-teal/10 px-3 py-2 text-[13px]">
              <Mark name="replyArrow" className="h-5 w-auto shrink-0 mt-0.5" fill="var(--color-teal)" />
              <div className="min-w-0 flex-1">
                <div className="text-muted text-[11px]">{t('participantChat.replyingTo', { author: formatPostAuthor(replyTarget, t) })}</div>
                <div className="truncate text-text">{replyTarget.type === 'poll' ? (pollShown(replyTarget, t).question ?? '') : postDisplayText(replyTarget, t)}</div>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label={t('participantChat.cancelReply')}
                className="mark-lift shrink-0 text-muted hover:text-text cursor-pointer bg-transparent border-0 p-0"
              >
                <Mark name="close" className="h-4 w-auto shrink-0" />
              </button>
            </div>
          )}
          <Field label={channel === 'room' ? t('organizerRoom.composeLabel') : channel === 'verified' ? t('verifiedChat.composeLabel') : t('participantChat.composeLabel')} htmlFor="chat-content" labelClassName="pl-4.5">
            <div className="relative">
              {mention.open && (
                <MentionList matches={mention.matches} highlight={mention.highlight} onChoose={mention.choose} />
              )}
              <textarea
                ref={messageRef}
                id="chat-content"
                maxLength={TEXT_LIMITS.post}
                value={message}
                onChange={(e) => mention.handleChange(e.target.value, e.target.selectionStart)}
                onKeyDown={(e) => {
                  mention.onKeyDown(e);
                }}
                onBlur={mention.close}
                rows={2}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                placeholder={channel === 'room' ? t('organizerRoom.composePlaceholder') : channel === 'verified' ? t('verifiedChat.composePlaceholder') : t('participantChat.composePlaceholder')}
              />
            </div>
          </Field>
          {composerError && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
              {composerError}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <EmojiPickerButton onSelect={insertEmoji} disabled={send.isPending} />
            {MEDIA_UPLOADS_ENABLED && channel !== 'verified' && (
              <>
                <PhotoAttachField value={imageBase64} onChange={setImageBase64} />
                <PdfAttachField value={pdf} onChange={setPdf} />
              </>
            )}
            <Button onClick={submit} disabled={send.isPending}>
              {send.isPending ? t('participantChat.sendCtaBusy') : replyTarget ? t('participantChat.sendReplyCta') : t('participantChat.sendCta')}
            </Button>
            <p className="min-w-0 flex-1 text-muted text-[11px]">
              {channel === 'room' ? t('organizerRoom.identityHint') : channel === 'verified' ? t('verifiedChat.identityHint') : t('participantChat.identityHint')}
            </p>
          </div>
          {channel === 'feed' && <PostLabelChoice value={postLabel} onChange={setPostLabel} />}
          </>
          )}
        </Card>
      ) : (
        <Card>
          <p role="status" className="text-muted text-sm">
            {t('participantChat.mutedNotice')}
          </p>
        </Card>
      )
      }
    />
  );
}

// An open poll shows no tally. The server sends the tally only once the poll has closed, and this asks
// again when the close time passes. A vote is sent by option position.
function PollMessage({ initiativeId, post: stored, actions, onReply }: { initiativeId: string; post: Post; actions?: ReactNode; onReply?: () => void }) {
  const { t } = useTranslation();
  useOpenedTexts();
  useOpenedNames();
  const post = pollShown(stored, t);
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const wasClosed = useRef(false);

  const pollClosed = post.closesAt != null && new Date(post.closesAt).getTime() <= now;

  useEffect(() => {
    if (!post.closesAt || pollClosed) return;
    const id = setInterval(() => setNow(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(id);
  }, [post.closesAt, pollClosed]);

  useEffect(() => {
    if (pollClosed && !wasClosed.current) {
      wasClosed.current = true;
      queryClient.invalidateQueries({ queryKey: postsQueryKey(initiativeId, channel) });
    }
  }, [pollClosed, queryClient, initiativeId, channel]);

  const respond = useMutation({
    mutationFn: (answer: PollAnswer) => submitPollResponse(authFetch, post.id, answer),
    onSuccess: (_result, answer) => {
      queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
        old?.map((p) => (p.id === post.id ? withOwnAnswer(p, answer) : p)),
      );
      setError('');
    },
    onError: (err) => {
      setError(err instanceof ApiError ? t('participantFeed.errorGeneric', { code: err.code }) : String(err));
    },
  });

  const tally = post.tally ?? [];
  const totalResponses = respondedCount(post);
  const optionCounts = (post.options ?? []).map((o, i) => tallyAt(tally, i, o)?.count ?? 0);
  const workforceSize = useWorkforceSize(initiativeId);

  const badge = pollClosed ? (
    <span className="text-xs text-muted border border-border px-1.5 py-0.5 rounded">{t('participantFeed.pollClosedBadge')}</span>
  ) : undefined;

  return (
    <MessageRow kind="poll" pollClosed={pollClosed} author={formatPostAuthor(post, t)} avatar={post.authorAvatar} emblem={post.authorEmblem} authorHandle={post.authorHandle} timestamp={post.createdAt} badge={badge} actions={actions} onReply={onReply} imageId={post.hasImage ? post.id : undefined} postId={post.id} replyCount={post.replyCount} initiativeId={initiativeId}>
      <div className="contents sm:grid sm:grid-cols-2 sm:gap-4 sm:items-start">
        <div>
          <div className={`text-[16px] font-semibold ${pollClosed ? 'mb-1' : 'mb-2'}`}>{post.question}</div>
          <StrikeVoteLines post={post} tally={pollClosed && post.tally ? optionCounts : null} />
          {pollClosed ? (
            <>
              <div className="text-muted text-[13px] mb-1">
                {workforceSize
                  ? t('workforce.pollResponses', { count: totalResponses, size: workforceSize })
                  : t('participantFeed.responseCount', { count: totalResponses })}
              </div>
              <div className="text-muted text-[13px]">{t('participantFeed.resultsIn')}</div>
            </>
          ) : (
            <>
              {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{error}</div>}
              <PollAnswerControls post={post} pending={respond.isPending} onAnswer={(answer) => respond.mutate(answer)} />
            </>
          )}
        </div>
        <div className="mt-4 sm:mt-0">
          {pollClosed ? (
            <PollResults post={post} initiativeId={initiativeId} />
          ) : post.closesAt ? (
            <div className="text-muted text-[13px]">
              {t('participantFeed.openUntil', { when: formatCloseTime(post.closesAt) })}
            </div>
          ) : (
            <div className="text-muted text-[13px]">{t('participantFeed.resultsPrivate')}</div>
          )}
        </div>
      </div>
      <PostSealNote initiativeId={initiativeId} post={post} />
    </MessageRow>
  );
}
