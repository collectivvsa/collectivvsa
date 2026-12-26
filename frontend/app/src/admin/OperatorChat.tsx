// One of the console's chats: the operators' own, the labor organizers' own, or the one they share.
// Messages are linked to no group or member, with replies, mentions, bookmarks and search.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import {
  deleteOperatorChat,
  editOperatorChat,
  listOperatorChat,
  listRoomPeople,
  listTeam,
  listOperatorChatBookmarks,
  postOperatorChat,
  removeOperatorChatBookmark,
  searchOperatorChat,
  setOperatorChatBookmark,
  type ChatRoom,
  type OperatorBookmarkScope,
  type OperatorChatMessage,
} from '../api/admin';
import { OperatorReplyReference, OperatorRepliesRow } from './OperatorChatReplies';
import { OperatorBookmarkBar, OperatorBookmarkableMessage } from './OperatorChatBookmarks';
import { DEFAULT_AVATAR } from '../components/avatars';
import { EmojiPickerButton, useCursorInsert } from '../components/EmojiPicker';
import { ChatLog } from '../features/feed/ChatLog';
import { AnchoredChat } from '../features/chat/AnchoredChat';
import { AnchorToggle } from '../features/chat/AnchorToggle';
import { SearchPanel } from '../features/search/SearchPanel';
import { toChatBatch } from '../features/search/chatMatches';
import { ComposerBubble } from '../features/chat/ComposerBubble';
import { MessageRow } from '../features/feed/MessageRow';
import { DELETE_MARK, EDIT_MARK, PostActionButton } from '../features/feed/PostActionButton';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../features/feed/NewMessagesDivider';
import { useReadMarker } from '../features/feed/useReadMarker';
import { SeekPostContext, useSeekPost } from '../features/feed/useSeekPost';
import { jumpToPost } from '../features/feed/threadView';
import { useAnchor } from '../features/chat/anchorMode';
import { ReferencesNote } from '../features/feed/ReferencesNote';
import { MentionList, useMentionPicker } from '../features/feed/useMentionPicker';
import { useOperatorReferences } from './useOperatorReferences';
import { ChatRoomProvider, chatKey, chatReadKey } from './chatRoom';
import { chatAuthorEmblem, useChatAuthorName } from './chatAuthor';
import { useAdminAuth } from './AdminAuthContext';
import {
  DEEP_LINK_RE,
  deepLinkLabelKey,
  deepLinkParams,
  opensFor,
  parseDeepLink,
  type AdminDeepLink,
} from './deepLinks';

const REFETCH_MS = 8_000;
const CHAT_PAGE = 50;
const MAX_CHAT_PAGES = 4;

const MENTION_RE = /(@[a-zA-Z0-9_.-]{3,32})(?![\w.-])/g;

function markMentions(text: string, resolved: Set<string>, keyBase: number): ReactNode[] {
  if (resolved.size === 0) return [<span key={keyBase}>{text}</span>];
  return text.split(MENTION_RE).map((chunk, i) =>
    chunk.startsWith('@') && resolved.has(chunk.slice(1).toLowerCase()) ? (
      <span key={`${keyBase}-${i}`} className="font-semibold text-teal">
        {chunk}
      </span>
    ) : (
      <span key={`${keyBase}-${i}`}>{chunk}</span>
    ),
  );
}

// A pasted console link becomes a button that opens that view, for a reader whose console has it: reports and
// support threads for an operator, members' conversations with labor organizers for a labor organizer. For
// anyone else it stays plain text, as does every other part of a message, other links included.
function MessageBody({
  body,
  mentions = [],
  onOpen,
  viewer,
}: {
  body: string;
  mentions?: string[];
  onOpen: (link: AdminDeepLink) => void;
  viewer: 'operator' | 'professional';
}) {
  const { t } = useTranslation();
  const resolved = new Set(mentions.map((m) => m.toLowerCase()));
  const parts: ReactNode[] = [];
  const re = new RegExp(DEEP_LINK_RE.source, 'g');
  let lastIndex = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    if (m.index > lastIndex) parts.push(...markMentions(body.slice(lastIndex, m.index), resolved, key++));
    const link = parseDeepLink(m[0]);
    if (link && opensFor(link, viewer)) {
      parts.push(
        <button
          key={key++}
          type="button"
          onClick={() => onOpen(link)}
          className="inline-flex items-center gap-1 align-baseline font-mono text-[12px] text-text border border-gold rounded-sm px-1.5 py-0.5 hover:bg-gold/10"
        >
          🔗 {t(`operatorChat.link.${deepLinkLabelKey(link)}`)}
        </button>,
      );
    } else {
      parts.push(<span key={key++}>{m[0]}</span>);
    }
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < body.length) parts.push(...markMentions(body.slice(lastIndex), resolved, key++));
  return <span className="whitespace-pre-wrap break-words">{parts}</span>;
}

function ChatMessageRow({
  message,
  onOpen,
  viewer,
  onReply,
  onEdit,
  onDelete,
  busy,
  myAdminId = null,
  myDisplayName = null,
  onDismissAlert,
  alertSuppressed = false,
}: {
  message: OperatorChatMessage;
  onOpen: (link: AdminDeepLink) => void;
  viewer: 'operator' | 'professional';
  onReply?: () => void;
  onEdit?: (body: string) => Promise<unknown>;
  onDelete?: () => void;
  busy?: boolean;
  myAdminId?: string | null;
  myDisplayName?: string | null;
  onDismissAlert?: () => void;
  alertSuppressed?: boolean;
}) {
  const { t } = useTranslation();
  const authorName = useChatAuthorName();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);

  const canManage = Boolean(onEdit || onDelete);
  const linkClass = 'bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0 disabled:opacity-50';

  async function saveEdit() {
    const trimmed = draft.trim();
    if (!trimmed || !onEdit) return;
    try {
      await onEdit(trimmed);
      setEditing(false);
    } catch {
    }
  }

  const actions = !canManage || editing ? undefined : confirming ? (
    <span className="flex items-center gap-2 text-xs">
      <span className="text-muted">{t('feedEdit.deleteConfirmPrompt')}</span>
      <button type="button" onClick={onDelete} disabled={busy} className="bg-transparent border-none text-red text-xs cursor-pointer px-0 disabled:opacity-50">
        {t('feedEdit.confirmCta')}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={linkClass}>
        {t('feedEdit.cancelCta')}
      </button>
    </span>
  ) : (
    <span className="contents">
      {onEdit && (
        <PostActionButton
          {...EDIT_MARK}
          action="edit"
          label={t('feedEdit.editCta')}
          tooltip={t('feedEdit.editTooltip')}
          onClick={() => {
            setDraft(message.body);
            setEditing(true);
          }}
        />
      )}
      {onDelete && (
        <PostActionButton
          {...DELETE_MARK}
          action="delete"
          label={t('feedEdit.deleteCta')}
          tooltip={t('feedEdit.deleteTooltip')}
          onClick={() => setConfirming(true)}
        />
      )}
    </span>
  );

  const repliesToMe = message.replyTo != null && myAdminId != null && message.replyTo.author.adminId === myAdminId;
  const namesMe =
    myDisplayName != null
    && (message.mentions ?? []).some((m) => m.toLowerCase() === myDisplayName.toLowerCase());

  return (
    <MessageRow
      kind="message"
      author={authorName(message.author)}
      avatar={message.author.avatar || DEFAULT_AVATAR}
      emblem={chatAuthorEmblem(message.author)}
      timestamp={message.createdAt}
      own={message.own}
      actions={actions}
      onReply={onReply}
      replyAlert={!message.own && (repliesToMe || namesMe) && !alertSuppressed}
      replyAlertKind={repliesToMe ? 'reply' : 'mention'}
      onDismissReplyAlert={onDismissAlert}
      replyReferenceSlot={
        message.replyTo ? <OperatorReplyReference replyTo={message.replyTo} reserveCorner={canManage} autoCollapse /> : undefined
      }
      repliesRowSlot={message.replyCount > 0 ? <OperatorRepliesRow messageId={message.id} replyCount={message.replyCount} autoCollapse /> : undefined}
    >
      {editing ? (
        <div>
          <textarea
            aria-label={t('feedEdit.editLabel')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
          />
          <div className="flex items-center gap-3 mt-2 text-xs">
            <button
              type="button"
              onClick={() => void saveEdit()}
              disabled={busy || !draft.trim()}
              className="bg-transparent border-none text-teal cursor-pointer px-0 disabled:opacity-50"
            >
              {t('feedEdit.editSaveCta')}
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={busy} className={linkClass}>
              {t('feedEdit.editCancelCta')}
            </button>
          </div>
        </div>
      ) : (
        <MessageBody body={message.body} mentions={message.mentions} onOpen={onOpen} viewer={viewer} />
      )}
    </MessageRow>
  );
}

// Polled every 8 seconds, with at most 200 messages loaded at a time. A read mark in this browser's local
// storage places the New divider and the tab's unread count.
export function OperatorChat({
  room = 'operators',
  viewer = 'operator',
}: {
  room?: ChatRoom;
  viewer?: 'operator' | 'professional';
}) {
  return (
    <ChatRoomProvider value={room}>
      <RoomChat room={room} viewer={viewer} />
    </ChatRoomProvider>
  );
}

function useRoomWords(room: ChatRoom, viewer: 'operator' | 'professional') {
  const { t } = useTranslation();
  if (room === 'operators') {
    return { note: t('operatorChat.note'), placeholder: t('operatorChat.placeholder'), search: t('search.teamPlaceholder'), empty: t('operatorChat.empty') };
  }
  if (room === 'professionals') {
    return {
      note: t('professionalConsole.ownNote'),
      placeholder: t('professionalConsole.ownPlaceholder'),
      search: t('professionalConsole.chatSearch'),
      empty: t('professionalConsole.chatEmpty'),
    };
  }
  return {
    note: viewer === 'operator' ? t('professionalConsole.sharedNoteOperator') : t('professionalConsole.sharedNote'),
    placeholder: t('professionalConsole.sharedPlaceholder'),
    search: t('professionalConsole.chatSearch'),
    empty: t('professionalConsole.chatEmpty'),
  };
}

function RoomChat({ room, viewer }: { room: ChatRoom; viewer: 'operator' | 'professional' }) {
  const { t } = useTranslation();
  const words = useRoomWords(room, viewer);
  const authorName = useChatAuthorName();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [, setSearchParams] = useSearchParams();
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [replyingTo, setReplyingTo] = useState<OperatorChatMessage | null>(null);
  const { ref: composerRef, insert: insertEmoji } = useCursorInsert(body, setBody);
  const [postedNonce, setPostedNonce] = useState(0);

  type ChatCursor = { dir: 'before' | 'after'; createdAt: string; id: string };
  const chat = useInfiniteQuery({
    queryKey: chatKey(room),
    queryFn: ({ pageParam }) =>
      listOperatorChat(adminFetch, room, {
        limit: CHAT_PAGE,
        before: pageParam?.dir === 'before' ? pageParam : undefined,
        after: pageParam?.dir === 'after' ? pageParam : undefined,
      }),
    initialPageParam: undefined as ChatCursor | undefined,
    getNextPageParam: (lastPage) => {
      const oldest = lastPage[lastPage.length - 1];
      return lastPage.length === CHAT_PAGE && oldest
        ? ({ dir: 'before', createdAt: oldest.createdAt, id: oldest.id } as ChatCursor)
        : undefined;
    },
    getPreviousPageParam: (firstPage) => {
      const newest = firstPage[0];
      return newest ? ({ dir: 'after', createdAt: newest.createdAt, id: newest.id } as ChatCursor) : undefined;
    },
    maxPages: MAX_CHAT_PAGES,
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const [pagesBehind, setPagesBehind] = useState(0);
  const loadOlderPage = async () => {
    const held = chat.data?.pages.length ?? 0;
    const res = await chat.fetchNextPage();
    const after = res.data?.pages.length ?? 0;
    if (held === MAX_CHAT_PAGES && after === MAX_CHAT_PAGES) setPagesBehind((n) => n + 1);
  };
  const loadNewerPage = async () => {
    await chat.fetchPreviousPage();
    setPagesBehind((n) => Math.max(0, n - 1));
  };
  const jumpToNewest = async () => {
    await queryClient.resetQueries({ queryKey: chatKey(room), exact: true });
    setPagesBehind(0);
  };

  const messages = [...(chat.data?.pages.flat() ?? [])].reverse();

  const marker = useReadMarker(chatReadKey(room));
  const openMarkerRef = useRef(marker.readAt);
  const firstUnreadId = messages.find((m) => m.createdAt > openMarkerRef.current && !m.own)?.id ?? null;
  const markRead = marker.markRead;

  // Posting sends the text and, for a reply, the message it answers. An operator can edit or delete only
  // their own messages, which the server also enforces.
  const post = useMutation({
    mutationFn: () => postOperatorChat(adminFetch, room, body.trim(), replyingTo?.id),
    onSuccess: () => {
      void jumpToNewest();
      setBody('');
      setError('');
      setReplyingTo(null);
      setPostedNonce((n) => n + 1);
    },
    onError: (err) => setError(describeError(t, err, 'admin.dashboard.error')),
  });

  const { anchored, setComposerOpen } = useAnchor();
  const startReply = (m: OperatorChatMessage) => {
    setReplyingTo(m);
    if (!anchored) {
      composerRef.current?.focus();
      return;
    }
    setComposerOpen(true);
    let focused = false;
    const focus = () => {
      if (focused) return;
      focused = true;
      composerRef.current?.focus();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    window.setTimeout(focus, 60);
  };

  const onMutateError = (err: unknown) => setError(describeError(t, err, 'admin.dashboard.error'));
  const editMsg = useMutation({
    mutationFn: (v: { id: string; body: string }) => editOperatorChat(adminFetch, room, v.id, v.body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKey(room) });
      setError('');
    },
    onError: onMutateError,
  });
  const deleteMsg = useMutation({
    mutationFn: (id: string) => deleteOperatorChat(adminFetch, room, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKey(room) });
      setError('');
    },
    onError: onMutateError,
  });
  const rowBusy = editMsg.isPending || deleteMsg.isPending;

  const bookmarksQuery = useQuery({
    queryKey: [...chatKey(room), 'bookmarks'],
    queryFn: () => listOperatorChatBookmarks(adminFetch, room),
    retry: false,
  });
  const bookmarks = bookmarksQuery.data ?? [];
  const refs = useOperatorReferences(room);
  const newestMessageId = chat.data?.pages[0]?.[0]?.id ?? null;
  const seenNewest = useRef<string | null>(null);
  useEffect(() => {
    if (newestMessageId === null) return;
    if (seenNewest.current !== null && seenNewest.current !== newestMessageId) void refs.invalidate();
    seenNewest.current = newestMessageId;
  });
  const team = useQuery({
    queryKey: ['admin', 'team'],
    queryFn: () => listTeam(adminFetch),
    staleTime: 5 * 60 * 1000,
    enabled: room === 'operators',
  });
  const people = useQuery({
    queryKey: [...chatKey(room), 'people'],
    queryFn: () => listRoomPeople(adminFetch, room as Exclude<ChatRoom, 'operators'>),
    staleTime: 5 * 60 * 1000,
    enabled: room !== 'operators',
  });
  const me = [...messages].reverse().find((m) => m.own)?.author ?? null;
  const [clearedAlerts, setClearedAlerts] = useState<Set<string>>(new Set());
  // The @ picker offers whoever reads this chat, leaving out withdrawn accounts and everyone who cannot
  // open it.
  const mentionNames = (() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const mine = me?.displayName?.toLowerCase() ?? null;
    const offer = (name: string | null | undefined) => {
      if (!name || !/^[a-zA-Z0-9_.-]{3,32}$/.test(name)) return;
      const key = name.toLowerCase();
      if (seen.has(key) || key === mine) return;
      seen.add(key);
      out.push(name);
    };
    if (room === 'operators') {
      for (const member of team.data ?? []) {
        if (!member.revoked && member.role === 'operator') offer(member.displayName);
      }
    }
    for (const person of people.data ?? []) offer(person.displayName);
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m?.own) offer(m?.author.displayName);
    }
    return out;
  })();

  const mention = useMentionPicker({
    value: body,
    onChange: setBody,
    candidates: mentionNames,
    textareaRef: composerRef,
  });

  const { seek, seeking, missing } = useSeekPost({
    onLoadOlder: () => loadOlderPage(),
    hasMore: chat.hasNextPage ?? false,
    jump: (id) => jumpToPost(id, 'opmsg'),
  });
  const invalidateBookmarks = () => void queryClient.invalidateQueries({ queryKey: [...chatKey(room), 'bookmarks'] });
  const saveBookmark = useMutation({
    mutationFn: (v: { messageId: string; name: string; scope: OperatorBookmarkScope; highPriority: boolean }) =>
      setOperatorChatBookmark(adminFetch, room, v.messageId, v.name, v.scope, v.highPriority),
    onSuccess: () => {
      invalidateBookmarks();
      setError('');
    },
    onError: onMutateError,
  });
  const removeBookmark = useMutation({
    mutationFn: (v: { messageId: string; scope: OperatorBookmarkScope }) => removeOperatorChatBookmark(adminFetch, room, v.messageId, v.scope),
    onSuccess: () => {
      invalidateBookmarks();
      setError('');
    },
    onError: onMutateError,
  });
  const bookmarkBusy = saveBookmark.isPending || removeBookmark.isPending;
  const bookmarksForMessage = (id: string) => bookmarks.filter((b) => b.messageId === id);

  const openDeepLink = (link: AdminDeepLink) => setSearchParams(deepLinkParams(link));

  return (
    <AnchoredChat
      className="flex flex-col gap-4"
      notice={
          <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
            {words.note}
          </div>
      }
      search={
        <SearchPanel
          leading={<AnchorToggle />}
          label={words.search}
          note={t('search.teamNote')}
          fetchBatch={(needle, cursor) => searchOperatorChat(adminFetch, room, { query: needle, cursor }).then((p) => toChatBatch(t, p))}
          onOpen={(match) => seek({ id: match.id, createdAt: match.createdAt })}
        />
      }
      bookmarks={
        chat.isError ? null : (
              <OperatorBookmarkBar
                bookmarks={bookmarks}
                onJump={(messageId) => seek({ id: messageId, createdAt: '' })}
                seeking={seeking}
                missing={missing}
              />
        )
      }
      log={
        chat.isError ? (
                <p role="alert" className="text-danger-fg text-sm">
                  {t('admin.dashboard.error', { code: chat.error instanceof ApiError ? chat.error.code : 'unknown' })}
                </p>
        ) : (
              <SeekPostContext.Provider value={seek}>
              <ChatLog
                bottomSlot={<ComposerBubble />}
                topNote={
                  <ReferencesNote
                    entries={refs.entries.map((e) => ({ postId: e.messageId, createdAt: e.createdAt, kind: e.kind }))}
                    total={refs.total}
                    onJump={(target) => seek({ id: target.id, createdAt: '' })}
                    onDismiss={refs.dismiss}
                    dismissing={refs.dismissing}
                    seeking={seeking}
                  />
                }
                scrollKey={messages.length ? messages[messages.length - 1]!.id : 'empty'}
                onSeen={markRead}
                isEmpty={messages.length === 0}
                emptyLabel={words.empty}
                itemCount={messages.length}
                hasMore={chat.hasNextPage ?? false}
                isLoadingOlder={chat.isFetchingNextPage}
                onLoadOlder={() => void loadOlderPage()}
                hasNewer={pagesBehind > 0}
                isLoadingNewer={chat.isFetchingPreviousPage}
                onLoadNewer={() => void loadNewerPage()}
                onJumpToNewest={jumpToNewest}
                scrollToBottomSignal={postedNonce}
                initialScrollToSelector={firstUnreadId ? NEW_DIVIDER_SELECTOR : undefined}
              >
                {messages.map((m) => {
                  const row = (
                    <OperatorBookmarkableMessage
                      key={m.id}
                      messageId={m.id}
                      bookmarks={bookmarksForMessage(m.id)}
                      onSave={(name, scope, highPriority) => saveBookmark.mutate({ messageId: m.id, name, scope, highPriority })}
                      onRemove={(scope) => removeBookmark.mutate({ messageId: m.id, scope })}
                      pending={bookmarkBusy}
                    >
                      <ChatMessageRow
                        message={m}
                        onOpen={openDeepLink}
                        viewer={viewer}
                        onReply={() => startReply(m)}
                        onEdit={m.own ? (edited) => editMsg.mutateAsync({ id: m.id, body: edited }) : undefined}
                        onDelete={m.own ? () => deleteMsg.mutate(m.id) : undefined}
                        busy={rowBusy}
                        myAdminId={me?.adminId ?? null}
                        myDisplayName={me?.displayName ?? null}
                        onDismissAlert={() => setClearedAlerts((prev) => new Set(prev).add(m.id))}
                        alertSuppressed={clearedAlerts.has(m.id) || refs.coveredByNote(m.createdAt)}
                      />
                    </OperatorBookmarkableMessage>
                  );
                  return m.id === firstUnreadId ? (
                    <Fragment key={m.id}>
                      <NewMessagesDivider />
                      {row}
                    </Fragment>
                  ) : (
                    row
                  );
                })}
              </ChatLog>
              </SeekPostContext.Provider>
        )
      }
      composer={
            <Card>
              {replyingTo && (
                <div className="flex items-center gap-2 mb-1.5 rounded border border-border/50 bg-surface/40 px-2 py-1 text-[12px] text-muted">
                  <Mark name="replyArrow" className="h-4 w-auto shrink-0" fill="var(--color-teal)" />
                  <span className="min-w-0 flex-1 truncate">{t('operatorChat.replyingTo', { author: authorName(replyingTo.author) })}</span>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    aria-label={t('operatorChat.cancelReply')}
                    title={t('operatorChat.cancelReply')}
                    className="shrink-0 inline-flex items-center justify-center rounded p-0.5 text-muted hover:text-text hover:bg-border/10 cursor-pointer"
                  >
                    <Mark name="close" className="h-4 w-auto shrink-0" />
                  </button>
                </div>
              )}
              <label htmlFor="operator-chat-input" className="sr-only">
                {words.placeholder}
              </label>
              <div className="relative">
                {mention.open && (
                  <MentionList matches={mention.matches} highlight={mention.highlight} onChoose={mention.choose} />
                )}
                <textarea
                  ref={composerRef}
                  id="operator-chat-input"
                  value={body}
                  onChange={(e) => mention.handleChange(e.target.value, e.target.selectionStart)}
                  rows={2}
                  className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                  placeholder={words.placeholder}
                  onBlur={mention.close}
                  onKeyDown={(e) => {
                    if (mention.onKeyDown(e)) return;
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim() && !post.isPending) {
                      e.preventDefault();
                      post.mutate();
                    }
                  }}
                />
              </div>
              {error && (
                <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 my-2 text-sm">
                  {error}
                </div>
              )}
              <div className="mt-2 flex items-center gap-3">
                <EmojiPickerButton onSelect={insertEmoji} disabled={post.isPending} placement="top" />
                <Button onClick={() => body.trim() && post.mutate()} disabled={post.isPending || !body.trim()}>
                  {post.isPending ? t('operatorChat.sending') : t('operatorChat.send')}
                </Button>
              </div>
            </Card>
      }
    />
  );
}
