// Reply chains in the console's chats: the message a reply answers and the replies under a message,
// each fetched only when opened.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { jumpToPost } from '../features/feed/threadView';
import { useSeekPostContext } from '../features/feed/useSeekPost';

const TREE_ARROW = 'h-4 w-auto shrink-0';
export const REPLIES_LOOK_EVERY_MS = 8_000;
const TREE_CHEVRON = 'h-3 w-auto shrink-0';

import { getOperatorChatMessage, getOperatorChatReplies, type OperatorChatMessage, type OperatorChatReplyRef } from '../api/admin';
import { COLLAPSE_AFTER_MS, getScrollParent, shortWhen } from '../features/feed/threadView';
import { useAdminAuth } from './AdminAuthContext';
import { chatKey, useChatRoom } from './chatRoom';
import { useChatAuthorName } from './chatAuthor';

function useOutOfViewCollapse(enabled: boolean, ref: React.RefObject<HTMLDivElement | null>, collapse: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) {
          timer = setTimeout(collapse, COLLAPSE_AFTER_MS);
        } else if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      },
      { root: getScrollParent(el), threshold: 0 },
    );
    io.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      io.disconnect();
    };
  }, [enabled]);
}

function jumpToOperatorMessage(messageId: string, seek: ((target: { id: string; createdAt: string }) => void) | null): void {
  if (jumpToPost(messageId, 'opmsg')) return;
  seek?.({ id: messageId, createdAt: '' });
}

function QuoteBody({ body }: { body: string }) {
  return <div className="text-[13px] [overflow-wrap:anywhere] whitespace-pre-wrap">{body}</div>;
}

export function OperatorReplyReference({
  replyTo,
  autoCollapse = false,
  reserveCorner = false,
}: {
  replyTo: OperatorChatReplyRef;
  autoCollapse?: boolean;
  reserveCorner?: boolean;
}) {
  const seek = useSeekPostContext();
  const jumpToOriginal = () => jumpToOperatorMessage(replyTo.id, seek);
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const room = useChatRoom();
  const authorName = useChatAuthorName();
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const parentQuery = useQuery({
    queryKey: [...chatKey(room), 'message', replyTo.id],
    queryFn: () => getOperatorChatMessage(adminFetch, room, replyTo.id),
    enabled: expanded,
    refetchInterval: REPLIES_LOOK_EVERY_MS,
  });

  useOutOfViewCollapse(autoCollapse && expanded, containerRef, () => setExpanded(false));

  const parent = parentQuery.data;
  return (
    <div ref={containerRef}>
      {expanded && (
        <div className="mb-1">
          {parentQuery.isPending ? (
            <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyLoading')}</div>
          ) : parentQuery.isError || !parent ? (
            <div className="text-muted text-[11px] italic px-1 py-0.5">{t('operatorChat.replyGone')}</div>
          ) : (
            <>
              {parent.replyTo && <OperatorReplyReference replyTo={parent.replyTo} />}
              <div className="rounded border border-border/50 bg-surface/40 px-2 py-1.5">
                <div className="text-[11px] text-muted mb-0.5">
                  {authorName(parent.author)} · {shortWhen(parent.createdAt)}
                </div>
                <QuoteBody body={parent.body} />
              </div>
            </>
          )}
        </div>
      )}
      <div className={`flex items-stretch gap-1 mb-1 ${reserveCorner ? 'pr-8' : ''}`}>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          title={t(expanded ? 'feed.replyCollapseTooltip' : 'feed.replyExpandTooltip')}
          className="min-w-0 flex-1 flex items-center gap-1.5 rounded border border-border/50 bg-transparent px-1.5 py-1 text-[11px] text-muted hover:bg-border/5 cursor-pointer"
        >
          <Mark name="replyArrow" className={TREE_ARROW} fill="var(--mark-quiet)" />
          <span className="min-w-0 flex-1 truncate text-left">{t('feed.replyingToRef', { author: authorName(replyTo.author), when: shortWhen(replyTo.createdAt) })}</span>
          <Mark name={expanded ? 'chevronUp' : 'chevronDown'} className={TREE_CHEVRON} fill="var(--mark-quiet)" />
        </button>
        <button
          type="button"
          onClick={jumpToOriginal}
          title={t('feed.replyJumpTo')}
          aria-label={t('feed.replyJumpTo')}
          className="mark-lift shrink-0 inline-flex items-center justify-center bg-transparent border-0 p-0.5 cursor-pointer"
        >
          <Mark name="chevronEndUp" className="h-5 w-auto" />
        </button>
      </div>
    </div>
  );
}

export function OperatorRepliesRow({ messageId, replyCount, autoCollapse = false }: { messageId: string; replyCount: number; autoCollapse?: boolean }) {
  const { t } = useTranslation();
  const authorName = useChatAuthorName();
  const [expanded, setExpanded] = useState(false);
  const [path, setPath] = useState<OperatorChatMessage[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useOutOfViewCollapse(autoCollapse && expanded, containerRef, () => {
    setExpanded(false);
    setPath([]);
  });

  const nodes = [messageId, ...path.map((p) => p.id)];
  const openAt = (level: number, reply: OperatorChatMessage) => {
    setPath((prev) => (prev[level]?.id === reply.id ? prev.slice(0, level) : [...prev.slice(0, level), reply]));
  };

  return (
    <div ref={containerRef} className="mt-1">
      <button
        type="button"
        onClick={() => {
          setPath([]);
          setExpanded((v) => !v);
        }}
        aria-expanded={expanded}
        title={t(expanded ? 'feed.repliesCollapseTooltip' : 'feed.repliesExpandTooltip')}
        className="w-full flex items-center gap-1.5 rounded border border-border/50 bg-transparent px-1.5 py-1 text-[11px] text-muted hover:bg-border/5 cursor-pointer"
      >
        <Mark name="forwardArrow" className={TREE_ARROW} fill="var(--mark-quiet)" />
        <span className="min-w-0 flex-1 truncate text-left">{t('feed.repliesCount', { count: replyCount })}</span>
        <Mark name={expanded ? 'chevronUp' : 'chevronDown'} className={TREE_CHEVRON} fill="var(--mark-quiet)" />
      </button>
      {expanded && (
        <div className="mt-1 flex flex-col gap-2">
          {nodes.map((nodeId, level) => (
            <OperatorReplyLevelList
              key={`${level}-${nodeId}`}
              nodeId={nodeId}
              openId={path[level]?.id ?? null}
              parentLabel={level === 0 ? null : authorName(path[level - 1]!.author)}
              onOpen={(reply) => openAt(level, reply)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function OperatorReplyLevelList({
  nodeId,
  openId,
  parentLabel,
  onOpen,
}: {
  nodeId: string;
  openId: string | null;
  parentLabel: string | null;
  onOpen: (reply: OperatorChatMessage) => void;
}) {
  const { t } = useTranslation();
  const seek = useSeekPostContext();
  const { adminFetch } = useAdminAuth();
  const room = useChatRoom();
  const authorName = useChatAuthorName();
  const q = useQuery({
    queryKey: [...chatKey(room), 'replies', nodeId],
    queryFn: () => getOperatorChatReplies(adminFetch, room, nodeId),
    refetchInterval: REPLIES_LOOK_EVERY_MS,
  });
  const replies = q.data ?? [];

  return (
    <div className={parentLabel != null ? 'border-t border-border/40 pt-2' : undefined}>
      {parentLabel != null && (
        <div className="text-[11px] text-teal mb-1 flex items-center gap-1">
          <Mark name="forwardArrow" className={TREE_ARROW} fill="var(--mark-quiet)" />
          <span className="min-w-0 flex-1 truncate">{t('feed.repliesToLabel', { author: parentLabel })}</span>
        </div>
      )}
      {q.isPending ? (
        <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyLoading')}</div>
      ) : q.isError ? (
        <div className="text-muted text-[11px] italic px-1 py-0.5">{t('operatorChat.replyGone')}</div>
      ) : (
        <div className="flex flex-col gap-1">
          {replies.map((reply) => {
            const open = openId === reply.id;
            const openable = reply.replyCount > 0;
            return (
              <div
                key={reply.id}
                className={`rounded border pl-2 pr-1.5 py-1.5 ${open ? 'border-teal/60 bg-teal/10' : 'border-border/50 bg-surface/40'}`}
              >
                <div className="flex items-center gap-1 mb-0.5">
                  <span className="text-[11px] text-muted min-w-0 flex-1 truncate">
                    {authorName(reply.author)} · {shortWhen(reply.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToOperatorMessage(reply.id, seek)}
                    title={t('feed.replyJumpToThis')}
                    aria-label={t('feed.replyJumpToThis')}
                    className="mark-lift shrink-0 inline-flex items-center justify-center bg-transparent border-0 p-0.5 cursor-pointer"
                  >
                    <Mark name="chevronEndDown" className="h-5 w-auto" />
                  </button>
                </div>
                <QuoteBody body={reply.body} />
                {openable && (
                  <button
                    type="button"
                    onClick={() => onOpen(reply)}
                    aria-expanded={open}
                    title={t(open ? 'feed.repliesCollapseTooltip' : 'feed.repliesExpandTooltip')}
                    className={`mt-1 w-full flex items-center gap-1.5 rounded border px-1.5 py-1 text-[11px] cursor-pointer ${open ? 'border-teal/60 bg-teal/15 text-text font-semibold' : 'border-border/50 bg-transparent text-muted hover:bg-border/5'}`}
                  >
                    <Mark name="forwardArrow" className={TREE_ARROW} fill="var(--mark-quiet)" />
                    <span className="min-w-0 flex-1 truncate text-left">{t('feed.repliesCount', { count: reply.replyCount })}</span>
                    <Mark name={open ? 'chevronUp' : 'chevronDown'} className={TREE_CHEVRON} fill="var(--mark-quiet)" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
