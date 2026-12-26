// A member's follow-up conversations with the operators: about a report they made, or about one of their
// own posts withheld on a copyright claim. Each follow-up is its own thread, apart from their own conversation with the operators.
import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { PenGlyph } from '../../components/PenGlyph';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import {
  getReportThread,
  markReportThreadRead,
  sendReportThreadMessage,
  type ReportThreadSummary,
  type SupportThreadPageOpts,
} from '../../api/support';
import { REPORT_THREADS_KEY, useReportThreadList } from './reportThreadsQuery';
import { formatDateTime } from '../../i18n/dates';
import { SupportMessageRow } from './SupportMessageRow';
import { useSupportThread } from './useSupportThread';
import { useOwnMessageFlash } from '../chat/useOwnMessageFlash';
import { ChatLog } from '../feed/ChatLog';
import { AnchoredChat } from '../chat/AnchoredChat';
import { AnchorToggle } from '../chat/AnchorToggle';
import { ComposerBubble } from '../chat/ComposerBubble';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../feed/NewMessagesDivider';
import { useOpenMarker } from '../feed/openMarker';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { useChatSeek } from '../search/useChatSeek';
import { searchInitiative } from '../../api/search';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';

const EPOCH = '1970-01-01T00:00:00.000Z';

export function ReportThreads({
  initiativeId,
  onRead,
}: {
  initiativeId: string;
  onRead: () => void;
}) {
  const { t } = useTranslation();
  const [openHandle, setOpenHandle] = useState<string | null>(null);

  const threads = useReportThreadList();

  const list = threads.data?.threads ?? [];
  const hasMore = threads.data?.hasMore ?? false;
  const handle = openHandle ?? list[0]?.handle ?? null;
  const current = list.find((th) => th.handle === handle) ?? null;

  if (threads.isPending) return null;

  if (list.length === 0) {
    return (
      <Card>
        <div className="flex items-start gap-3">
          <NoteMark
            name="report"
            size={40}
            className="mark-lit shrink-0"
            fill="var(--mark-paper)"
            tertiaryFill="var(--color-gold)"
            shadow="var(--mark-shadow)"
          />
          <p className="text-muted text-[14px] leading-relaxed">{t('support.reportsEmpty')}</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {list.length > 1 && (
        <ThreadChooser list={list} current={handle} onPick={setOpenHandle} hasMore={hasMore} />
      )}
      {current && (
        <ReportConversation key={current.handle} initiativeId={initiativeId} thread={current} onRead={onRead} />
      )}
    </div>
  );
}

const FADE = '28px';

export function fadeMaskImage(above: boolean, below: boolean): string | undefined {
  if (!above && !below) return undefined;
  const stops = [above ? 'transparent' : 'black', above ? `black ${FADE}` : null, below ? `black calc(100% - ${FADE})` : null, below ? 'transparent' : 'black']
    .filter(Boolean)
    .join(', ');
  return `linear-gradient(to bottom, ${stops})`;
}

export const FADE_VAR = '--report-list-fade';

function fadeStyle(image: string | undefined): CSSProperties | undefined {
  return image === undefined ? undefined : ({ [FADE_VAR]: image } as CSSProperties);
}

function ThreadChooser({
  list,
  current,
  onPick,
  hasMore,
}: {
  list: ReportThreadSummary[];
  current: string | null;
  onPick: (handle: string) => void;
  hasMore: boolean;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState({ above: false, below: false });
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => {
      const above = el.scrollTop > 1;
      const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setCut((now) => (now.above === above && now.below === below ? now : { above, below }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      resize?.disconnect();
    };
  }, [list.length, hasMore]);
  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={t('support.tabReports')}
      data-more-above={cut.above || undefined}
      data-more-below={cut.below || undefined}
      style={fadeStyle(fadeMaskImage(cut.above, cut.below))}
      className="mb-4 flex max-h-[30vh] flex-col gap-2 overflow-y-auto overscroll-contain [mask-image:var(--report-list-fade)] [-webkit-mask-image:var(--report-list-fade)]"
    >
      {list.map((th) => (
        <button
          key={th.handle}
          type="button"
          role="tab"
          onClick={() => onPick(th.handle)}
          aria-selected={th.handle === current}
          className={`text-left rounded-md border-2 px-3 py-2.5 cursor-pointer bg-bg ${
            th.handle === current ? 'border-gold' : 'border-border hover:-translate-y-px'
          }`}
        >
          <div data-testid="report-thread-row" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
            <span className="min-w-0 text-text text-sm font-medium">
              {th.kind === 'takedown'
                ? t('support.takedownTitle')
                : t('support.reportsReason', { reason: t(`report.reason.${th.reason}`) })}
            </span>
            {th.unread > 0 ? (
              <span className="font-mono text-[10px] uppercase tracking-wide text-danger-fg">
                {t('support.reportsUnread', { count: th.unread })}
              </span>
            ) : (
              th.awaitingYou && (
                <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
                  {t('support.reportsAwaitingYou')}
                </span>
              )
            )}
          </div>
          <div className="text-muted text-[12px] mt-0.5">
            {t('support.reportsFiledOn', { date: formatDateTime(th.reportedAt) })}
          </div>
        </button>
      ))}
      {hasMore && <p className="text-muted text-[12px] px-1">{t('support.reportsCapped')}</p>}
    </div>
  );
}

// One follow-up. The member cannot edit or delete their messages here, and how far they have read this
// thread is sent to the server.
function ReportConversation({
  initiativeId,
  thread,
  onRead,
}: {
  initiativeId: string;
  thread: ReportThreadSummary;
  onRead: () => void;
}) {
  const { handle, reason, reportedAt } = thread;
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [postedNonce, setPostedNonce] = useState(0);
  const { ref: messageRef, insert: insertEmoji } = useCursorInsert(message, setMessage);

  const queryKey = ['support', 'report-thread', handle];
  const fetchPage = useCallback(
    (opts: SupportThreadPageOpts) => getReportThread(authFetch, handle, opts),
    [authFetch, handle],
  );
  const { messages, loadOlder, loadNewer, loadNewest, toPresent, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query } =
    useSupportThread(queryKey, fetchPage);
  const flashOwnMessage = useOwnMessageFlash(messages);
  const goToMessage = useChatSeek({ loadOlder, hasMore });

  const openMarker = useOpenMarker(thread.readAt ?? EPOCH, true);

  const markRead = useMutation({
    mutationFn: (iso: string) => markReportThreadRead(authFetch, handle, iso),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: REPORT_THREADS_KEY });
      onRead();
    },
  });
  const firstUnreadId =
    openMarker === null
      ? null
      : (messages.find((m) => m.createdAt > openMarker && m.senderRole === 'admin')?.id ?? null);

  const send = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: () => sendReportThreadMessage(authFetch, handle, message.trim()),
    onSuccess: async (sent, _v, ctx) => {
      if (!ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]))) return;
      setMessage('');
      setError('');
      void queryClient.invalidateQueries({ queryKey: REPORT_THREADS_KEY });
      await toPresent();
      setPostedNonce((n) => n + 1);
      flashOwnMessage(sent.id);
    },
    onError: (err) => setError(describeError(t, err, 'support.errorGeneric')),
  });

  function submit() {
    if (!message.trim()) return;
    send.mutate();
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="font-display text-base font-semibold mb-1">
          {thread.kind === 'takedown'
            ? t('support.takedownTitle')
            : t('support.reportsReason', { reason: t(`report.reason.${reason}`) })}
        </div>
        <div className="text-muted text-[12px]">
          {thread.kind === 'takedown'
            ? t('support.takedownWithheldOn', { date: formatDateTime(reportedAt) })
            : t('support.reportsFiledOn', { date: formatDateTime(reportedAt) })}
        </div>
        <p className="text-muted text-[12px] leading-snug mt-2">
          {thread.kind === 'takedown' ? t('support.takedownIntro') : t('support.reportsIntro')}
        </p>
      </Card>

      <AnchoredChat
        className="flex flex-col gap-4"
        search={
          <SearchPanel
            leading={<AnchorToggle />}
            label={t('search.reportThreadPlaceholder')}
            fetchBatch={(query, cursor) =>
              searchInitiative(authFetch, initiativeId, { scope: 'reportThread', handle, query, cursor }).then((p) =>
                toChatBatch(t, p),
              )
            }
            onOpen={(match) => goToMessage(match.id)}
          />
        }
        log={
          query.isError && messages.length === 0 ? (
            <Card>
              <p role="alert" className="text-sm mb-3">
                {t('support.loadError')}
              </p>
              <Button variant="secondary" onClick={() => void query.refetch()}>
                {t('feed.retry')}
              </Button>
            </Card>
          ) : (
            <ChatLog
              bottomSlot={<ComposerBubble />}
              scrollKey={messages.length ? messages[messages.length - 1].id : 'empty'}
              onSeen={(iso) => markRead.mutate(iso)}
              isEmpty={messages.length === 0}
              emptyLabel={t('support.empty')}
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
                const row = <SupportMessageRow key={m.id} message={m} own={m.senderRole === 'member'} />;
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
          <Card className="relative">
            <span className="pointer-events-none absolute -left-2 -top-3 z-10">
              <PenGlyph className="h-36 w-auto" />
            </span>
            <Field label={t('support.reportsComposeLabel')} htmlFor={`report-reply-${handle}`} labelClassName="pl-4.5">
              <textarea
                ref={messageRef}
                id={`report-reply-${handle}`}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={2}
                maxLength={4000}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                placeholder={t('support.composePlaceholder')}
              />
            </Field>
            {error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {error}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <EmojiPickerButton onSelect={insertEmoji} disabled={send.isPending} placement="top" />
              <Button onClick={submit} disabled={send.isPending}>
                {send.isPending ? t('support.sendCtaBusy') : t('support.sendCta')}
              </Button>
            </div>
          </Card>
        }
      />
    </div>
  );
}
