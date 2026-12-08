// The operator console's support inbox: members' Contact us threads, each known by an opaque handle with
// no member or group named, and the open thread with a reply box and the operator's private note.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from '../components/ui';
import { ApiError } from '../api/client';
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
} from '../api/admin';
import { EmojiPickerButton, useCursorInsert } from '../components/EmojiPicker';
import { AdminNote } from './AdminNote';
import { SearchPanel } from '../features/search/SearchPanel';
import { AnchoredChat } from '../features/chat/AnchoredChat';
import { AnchorToggle } from '../features/chat/AnchorToggle';
import { ComposerBubble } from '../features/chat/ComposerBubble';
import { scrollToChatRow, toChatBatch } from '../features/search/chatMatches';
import { CopyLinkButton } from './CopyLinkButton';
import { supportConversationLink } from './deepLinks';
import type { SupportThreadPageOpts } from '../api/support';
import { ChatLog } from '../features/feed/ChatLog';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../features/feed/NewMessagesDivider';
import { SupportMessageRow } from '../features/support/SupportMessageRow';
import { useSupportThread } from '../features/support/useSupportThread';
import { useReadMarker } from '../features/feed/useReadMarker';
import { useAdminAuth } from './AdminAuthContext';
import { formatDateTime } from '../i18n/dates';

const REFETCH_MS = 15_000;
const CONVERSATIONS_PAGE = 100;
const MAX_QUEUE_PAGES = 3;

function formatTime(iso: string): string {
  return formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function shortHandle(handle: string): string {
  return handle.slice(0, 8);
}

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
function Thread({ handle }: { handle: string }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const { ref: replyRef, insert: insertEmoji } = useCursorInsert(body, setBody);
  const [postedNonce, setPostedNonce] = useState(0);

  const queryKey = ['admin', 'support', handle];
  const fetchPage = useCallback(
    (opts: SupportThreadPageOpts) => getSupportThread(adminFetch, handle, opts),
    [adminFetch, handle],
  );
  const { messages, loadOlder, loadNewer, loadNewest, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query } =
    useSupportThread(queryKey, fetchPage);

  const noteQuery = useQuery({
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
    mutationFn: () => postSupportReply(adminFetch, handle, body.trim()),
    onSuccess: (sent, _v, ctx) => {
      ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'support'], exact: true });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'queue-counts'] });
      setBody('');
      setError('');
      setPostedNonce((n) => n + 1);
    },
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? err.code === 'conversation_not_found'
            ? t('support.admin.notFound')
            : t('admin.dashboard.error', { code: err.code })
          : String(err),
      );
    },
  });

  const editReply = useMutation({
    mutationFn: ({ id, body: next }: { id: string; body: string }) =>
      editAdminSupportMessage(adminFetch, handle, id, next),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      setError('');
    },
    onError: (err) => setError(err instanceof ApiError ? t('admin.dashboard.error', { code: err.code }) : String(err)),
  });

  const deleteReply = useMutation({
    mutationFn: (id: string) => deleteAdminSupportMessage(adminFetch, handle, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'support'], exact: true });
      setError('');
    },
    onError: (err) => setError(err instanceof ApiError ? t('admin.dashboard.error', { code: err.code }) : String(err)),
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-mono text-sm text-muted">
          {t('support.admin.threadHeading')} · <span className="font-bold text-text">{shortHandle(handle)}</span>
        </div>
        <CopyLinkButton link={supportConversationLink(handle)} label={t('support.admin.copyLink')} />
      </div>

      <AnchoredChat
        className="flex flex-col gap-3"
        search={
          <SearchPanel
          leading={<AnchorToggle />}
            label={t('search.threadPlaceholder')}
            fetchBatch={(needle, cursor) =>
              searchSupportThread(adminFetch, handle, { query: needle, cursor }).then((p) => toChatBatch(t, p))
            }
            onOpen={(match) => scrollToChatRow(match.id)}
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
              emptyLabel={t('support.admin.empty')}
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

// The list shows threads awaiting a reply first, with a message count and the last time, polled every 15
// seconds. A link pasted in the team chat opens a thread by its handle.
export function SupportInbox({ deepLink }: { deepLink?: { handle?: string } }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const [selected, setSelected] = useState<string | null>(null);

  const deepHandle = deepLink?.handle;
  useEffect(() => {
    if (deepHandle) setSelected(deepHandle);
  }, [deepHandle]);

  const listQuery = useInfiniteQuery({
    queryKey: ['admin', 'support'],
    queryFn: ({ pageParam }) => listSupportConversations(adminFetch, { limit: CONVERSATIONS_PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length * CONVERSATIONS_PAGE : undefined),
    getPreviousPageParam: (_firstPage, _allPages, firstPageParam) =>
      firstPageParam > 0 ? Math.max(0, firstPageParam - CONVERSATIONS_PAGE) : undefined,
    maxPages: MAX_QUEUE_PAGES,
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const conversations = listQuery.data?.pages.flatMap((p) => p.conversations) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('support.admin.blindNote')}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-1">
          <h2 className="font-display text-lg font-semibold mb-2">{t('support.admin.listHeading')}</h2>
          {listQuery.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
          {listQuery.isError && (
            <p role="alert" className="text-danger-fg text-sm">
              {t('support.admin.loadError')}
            </p>
          )}
          {!listQuery.isLoading && !listQuery.isError && conversations.length === 0 && (
            <p className="text-muted text-sm">{t('support.admin.empty')}</p>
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
                onSelect={() => setSelected(c.handle)}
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

        <div className="md:col-span-2">
          <div>
            {selected ? (
              <Thread key={selected} handle={selected} />
            ) : (
              <p className="text-muted text-sm">{t('support.admin.selectPrompt')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
