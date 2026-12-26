// The console's inbox of members' conversations: those with the operators for the operators, or those with
// labor organizers for them. Each is known by an opaque handle with no member or group named, and the
// open one has a reply box and, for the operators, their private note.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import {
  getSupportNote,
  getSupportThread,
  listSupportConversations,
  postSupportReply,
  editAdminSupportMessage,
  deleteAdminSupportMessage,
  saveSupportNote,
  searchSupportThread,
  type AdminSupportConversation,
  type InboxOf,
} from '../api/admin';
import { EmojiPickerButton, useCursorInsert } from '../components/EmojiPicker';
import { AdminNote } from './AdminNote';
import { SearchPanel } from '../features/search/SearchPanel';
import { AnchoredChat } from '../features/chat/AnchoredChat';
import { AnchorToggle } from '../features/chat/AnchorToggle';
import { ComposerBubble } from '../features/chat/ComposerBubble';
import { toChatBatch } from '../features/search/chatMatches';
import { useChatSeek } from '../features/search/useChatSeek';
import { CopyLinkButton } from './CopyLinkButton';
import { memberConversationLink, supportConversationLink } from './deepLinks';
import type { SupportThreadPageOpts } from '../api/support';
import { ChatLog } from '../features/feed/ChatLog';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../features/feed/NewMessagesDivider';
import { SupportMessageRow } from '../features/support/SupportMessageRow';
import { useSupportThread } from '../features/support/useSupportThread';
import { useOwnMessageFlash } from '../features/chat/useOwnMessageFlash';
import { useReadMarker } from '../features/feed/useReadMarker';
import { useAdminAuth } from './AdminAuthContext';
import { formatDateTime } from '../i18n/dates';
import { revealOpenedItem } from './revealOnScreen';
import { inboxKey } from './inboxKey';

const REFETCH_MS = 15_000;
const CONVERSATIONS_PAGE = 100;
const MAX_QUEUE_PAGES = 3;

function formatTime(iso: string): string {
  return formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function shortHandle(handle: string): string {
  return handle.slice(0, 8);
}

const badgeKey = (inbox: InboxOf) => (inbox === 'operators' ? ['admin', 'queue-counts'] : ['admin', 'professional-status']);

function ConversationRow({
  convo,
  selected,
  onSelect,
}: {
  convo: AdminSupportConversation;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-left border-2 rounded-md px-3 py-2 transition-colors ${
        selected ? 'border-gold bg-gold/10' : 'border-border bg-bg hover:bg-surface'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm font-bold">{shortHandle(convo.handle)}</span>
        {convo.awaitingReply ? (
          <span className="text-[10px] font-bold uppercase tracking-wide text-red border border-red rounded-sm px-1.5 py-0.5">
            {t('support.admin.awaiting')}
          </span>
        ) : (
          <span className="text-[10px] uppercase tracking-wide text-muted">{t('support.admin.answered')}</span>
        )}
      </div>
      <div className="text-[11px] text-muted mt-1">
        {t('support.admin.messageCount', { count: convo.messageCount })} · {formatTime(convo.lastAt)}
      </div>
    </button>
  );
}

// One thread. Operators reply, and edit or delete only their own replies. Search covers this thread only.
// A read mark per thread is kept in this browser's local storage to show where new member messages begin.
function Thread({ inbox, handle, onOpenNext }: { inbox: InboxOf; handle: string; onOpenNext?: () => void }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const { ref: replyRef, insert: insertEmoji } = useCursorInsert(body, setBody);
  const [postedNonce, setPostedNonce] = useState(0);

  const queryKey = [...inboxKey(inbox), handle];
  const fetchPage = useCallback(
    (opts: SupportThreadPageOpts) => getSupportThread(adminFetch, inbox, handle, opts),
    [adminFetch, inbox, handle],
  );
  const { messages, loadOlder, loadNewer, loadNewest, toPresent, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query } =
    useSupportThread(queryKey, fetchPage);
  const flashOwnMessage = useOwnMessageFlash(messages);

  const goToMessage = useChatSeek({ loadOlder, hasMore });

  const noteQuery = useQuery({
    enabled: inbox === 'operators',
    queryKey: ['admin', 'support-note', handle],
    queryFn: () => getSupportNote(adminFetch, handle),
    retry: false,
  });

  const marker = useReadMarker(`read:admin-support:${handle}`);
  const openMarkerRef = useRef(marker.readAt);
  const firstUnreadId =
    messages.find((m) => m.createdAt > openMarkerRef.current && m.senderRole === 'member')?.id ?? null;
  const markRead = marker.markRead;

  const reply = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: () => postSupportReply(adminFetch, inbox, handle, body.trim()),
    onSuccess: async (sent, _v, ctx) => {
      ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]));
      void queryClient.invalidateQueries({ queryKey: inboxKey(inbox), exact: true });
      void queryClient.invalidateQueries({ queryKey: badgeKey(inbox) });
      setBody('');
      setError('');
      await toPresent();
      setPostedNonce((n) => n + 1);
      flashOwnMessage(sent.id);
    },
    onError: (err) => {
      setError(
        err instanceof ApiError && err.code === 'conversation_not_found'
          ? t('support.admin.notFound')
          : describeError(t, err, 'admin.dashboard.error'),
      );
    },
  });

  const editReply = useMutation({
    mutationFn: ({ id, body: next }: { id: string; body: string }) =>
      editAdminSupportMessage(adminFetch, inbox, handle, id, next),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      setError('');
    },
    onError: (err) => setError(describeError(t, err, 'admin.dashboard.error')),
  });

  const deleteReply = useMutation({
    mutationFn: (id: string) => deleteAdminSupportMessage(adminFetch, inbox, handle, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: inboxKey(inbox), exact: true });
      setError('');
    },
    onError: (err) => setError(describeError(t, err, 'admin.dashboard.error')),
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-mono text-sm text-muted">
          {t('support.admin.threadHeading')} · <span className="font-bold text-text">{shortHandle(handle)}</span>
        </div>
        <CopyLinkButton
          link={inbox === 'operators' ? supportConversationLink(handle) : memberConversationLink(handle)}
          label={t('support.admin.copyLink')}
          title={inbox === 'operators' ? undefined : t('professionalConsole.copyLinkTitle')}
        />
      </div>

      <AnchoredChat
        className="flex flex-col gap-3"
        search={
          <SearchPanel
          leading={<AnchorToggle />}
            label={t('search.threadPlaceholder')}
            fetchBatch={(needle, cursor) =>
              searchSupportThread(adminFetch, inbox, handle, { query: needle, cursor }).then((p) => toChatBatch(t, p))
            }
            onOpen={(match) => goToMessage(match.id)}
          />
        }
        log={
          query.isError ? (
            <p role="alert" className="text-danger-fg text-sm">
              {t('admin.dashboard.error', { code: query.error instanceof ApiError ? query.error.code : 'unknown' })}
            </p>
          ) : (
            <ChatLog
              bottomSlot={<ComposerBubble />}
              scrollKey={messages.length ? messages[messages.length - 1].id : 'empty'}
              onSeen={markRead}
              isEmpty={messages.length === 0}
              emptyLabel={inbox === 'operators' ? t('support.admin.empty') : t('professionalConsole.empty')}
              itemCount={messages.length}
              hasMore={hasMore}
              isLoadingOlder={isLoadingOlder}
              onLoadOlder={loadOlder}
              hasNewer={hasNewer}
              isLoadingNewer={isLoadingNewer}
              onLoadNewer={loadNewer}
              onJumpToNewest={loadNewest}
              scrollToBottomSignal={postedNonce}
              initialScrollToSelector={firstUnreadId ? NEW_DIVIDER_SELECTOR : undefined}
            >
              {messages.map((m) => {
                const row = (
                  <SupportMessageRow
                    key={m.id}
                    message={m}
                    who={inbox === 'professionals' ? 'professional' : 'team'}
                    own={m.senderRole === 'admin'}
                    busy={editReply.isPending || deleteReply.isPending}
                    onEdit={m.mine ? (next) => editReply.mutateAsync({ id: m.id, body: next }) : undefined}
                    onDelete={m.mine ? () => deleteReply.mutate(m.id) : undefined}
                  />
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
          )
        }
        composer={
          <Card>
            <Field label={t('support.admin.threadHeading')} htmlFor="support-reply">
              <textarea
                ref={replyRef}
                id="support-reply"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={3}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                placeholder={t('support.admin.replyPlaceholder')}
              />
            </Field>
            {error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {error}
              </div>
            )}
            <div className="flex items-center gap-3">
              <EmojiPickerButton onSelect={insertEmoji} disabled={reply.isPending} placement="top" />
              <Button onClick={() => body.trim() && reply.mutate()} disabled={reply.isPending}>
                {reply.isPending ? t('support.admin.replyCtaBusy') : t('support.admin.replyCta')}
              </Button>
            </div>
            {postedNonce > 0 && onOpenNext && (
              <div className="mt-3">
                <Button variant="ghost" onClick={onOpenNext}>
                  {t('support.admin.openNextWaiting')}
                </Button>
              </div>
            )}
          </Card>
        }
      />

      {noteQuery.isSuccess && (
        <AdminNote
          initialNote={noteQuery.data.note}
          onSave={(note) =>
            saveSupportNote(adminFetch, handle, note).then(() =>
              queryClient.invalidateQueries({ queryKey: ['admin', 'support-note', handle] }),
            )
          }
        />
      )}
    </div>
  );
}

function oldestWaiting(conversations: AdminSupportConversation[], except: string | null = null): AdminSupportConversation | null {
  let oldest: AdminSupportConversation | null = null;
  for (const c of conversations) {
    if (c.awaitingReply && c.handle !== except && (!oldest || c.lastAt < oldest.lastAt)) oldest = c;
  }
  return oldest;
}

// The list shows threads awaiting a reply first, with a message count and the last time, polled every 15
// seconds. A link pasted in the team chat opens a thread by its handle.
export function SupportInbox({
  inbox = 'operators',
  deepLink,
}: {
  inbox?: InboxOf;
  deepLink?: {
    handle?: string;
    openOldestWaiting?: boolean;
  };
}) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const [selected, setSelected] = useState<string | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  const listColumnRef = useRef<HTMLDivElement>(null);
  const detailColumnRef = useRef<HTMLDivElement>(null);
  const openThread = (handle: string) => {
    setSelected(handle);
    setRevealTick((n) => n + 1);
  };

  const deepHandle = deepLink?.handle;
  useEffect(() => {
    if (deepHandle) openThread(deepHandle);
  }, [deepHandle]);

  const listQuery = useInfiniteQuery({
    queryKey: inboxKey(inbox),
    queryFn: ({ pageParam }) => listSupportConversations(adminFetch, inbox, { limit: CONVERSATIONS_PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length * CONVERSATIONS_PAGE : undefined),
    getPreviousPageParam: (_firstPage, _allPages, firstPageParam) =>
      firstPageParam > 0 ? Math.max(0, firstPageParam - CONVERSATIONS_PAGE) : undefined,
    maxPages: MAX_QUEUE_PAGES,
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const conversations = listQuery.data?.pages.flatMap((p) => p.conversations) ?? [];

  const listSettled = !listQuery.isLoading;
  const revealedTick = useRef(0);
  useEffect(() => {
    if (revealTick === revealedTick.current || !listSettled) return;
    revealedTick.current = revealTick;
    revealOpenedItem(detailColumnRef, listColumnRef);
  }, [revealTick, listSettled]);

  const dlOldest = deepLink?.openOldestWaiting ?? false;
  const pickedOldest = useRef(false);
  useEffect(() => {
    if (!dlOldest) {
      pickedOldest.current = false;
      return;
    }
    if (pickedOldest.current || !listQuery.data) return;
    pickedOldest.current = true;
    const oldest = oldestWaiting(listQuery.data.pages.flatMap((p) => p.conversations));
    if (oldest) openThread(oldest.handle);
  }, [dlOldest, listQuery.data]);

  const nextWaiting = oldestWaiting(conversations, selected);

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('support.admin.blindNote')}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div ref={listColumnRef} className="md:col-span-1">
          <h2 className="font-display text-lg font-semibold mb-2">{t('support.admin.listHeading')}</h2>
          {listQuery.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
          {listQuery.isError && (
            <p role="alert" className="text-danger-fg text-sm">
              {inbox === 'operators' ? t('support.admin.loadError') : t('professionalConsole.loadError')}
            </p>
          )}
          {!listQuery.isLoading && !listQuery.isError && conversations.length === 0 && (
            <p className="text-muted text-sm">{inbox === 'operators' ? t('support.admin.empty') : t('professionalConsole.empty')}</p>
          )}
          <div className="flex flex-col gap-2 max-h-[70vh] overflow-y-auto pr-1">
            {listQuery.hasPreviousPage && (
              <Button
                variant="ghost"
                onClick={() => void listQuery.fetchPreviousPage()}
                disabled={listQuery.isFetchingPreviousPage}
              >
                {listQuery.isFetchingPreviousPage ? t('support.admin.loadingMore') : t('data.loadEarlier')}
              </Button>
            )}
            {conversations.map((c) => (
              <ConversationRow
                key={c.handle}
                convo={c}
                selected={c.handle === selected}
                onSelect={() => openThread(c.handle)}
              />
            ))}
            {listQuery.hasNextPage && (
              <Button
                variant="ghost"
                onClick={() => void listQuery.fetchNextPage()}
                disabled={listQuery.isFetchingNextPage}
              >
                {listQuery.isFetchingNextPage ? t('support.admin.loadingMore') : t('support.admin.loadMore')}
              </Button>
            )}
          </div>
        </div>

        <div ref={detailColumnRef} data-opened-item="" className="md:col-span-2 scroll-mt-4">
          <div>
            {selected ? (
              <Thread
                key={selected}
                inbox={inbox}
                handle={selected}
                onOpenNext={nextWaiting ? () => openThread(nextWaiting.handle) : undefined}
              />
            ) : (
              <p className="text-muted text-sm">{t('support.admin.selectPrompt')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
