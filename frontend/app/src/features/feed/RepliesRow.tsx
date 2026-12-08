// A post's replies, opened one level at a time below it. Each level is fetched when it is opened, and its
// sealed words are opened on this device.
import { pollShown } from './sealedPoll';
import { useEffect, useRef, useState } from 'react';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useAuth } from '../../auth/AuthContext';
import { getReplies } from '../../api/posts';
import { formatPostAuthor } from './formatAuthor';
import { postDisplayText } from './automatedAnnouncement';
import { Linkify } from '../../components/Linkify';
import { COLLAPSE_AFTER_MS, getScrollParent, jumpToPost, outsideLoadedRange, shortWhen } from './threadView';
import { useSeekPostContext } from './useSeekPost';
import type { Post } from '../../api/types';
import { inChannel } from '../../api/posts';
import { useFeedChannel } from './feedChannel';
import { QuoteSealNote } from '../e2ee/PostSealNote';

export function RepliesRow({
  postId,
  replyCount,
  autoCollapse = false,
}: {
  postId: string;
  replyCount: number;
  autoCollapse?: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [path, setPath] = useState<Post[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoCollapse || !expanded) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const target = el.closest('[id^="post-"]') ?? el;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) {
          timer = setTimeout(() => {
            setExpanded(false);
            setPath([]);
          }, COLLAPSE_AFTER_MS);
        } else if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      },
      { root: getScrollParent(el), threshold: 0 },
    );
    io.observe(target);
    return () => {
      if (timer) clearTimeout(timer);
      io.disconnect();
    };
  }, [autoCollapse, expanded]);

  const nodes = [postId, ...path.map((p) => p.id)];

  const openAt = (level: number, reply: Post) => {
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
        className="w-full flex items-center gap-1 rounded border border-border/50 bg-transparent px-1.5 py-0.5 text-[11px] text-muted hover:bg-border/5 cursor-pointer"
      >
        <Mark name="forwardArrow" className="h-3.5 w-auto shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{t('feed.repliesCount', { count: replyCount })}</span>
        {expanded ? (
          <Mark name="chevronUp" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
        ) : (
          <Mark name="chevronDown" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
        )}
      </button>
      {expanded && (
        <div className="mt-1 flex flex-col gap-2">
          {nodes.map((nodeId, level) => (
            <ReplyLevelList
              key={`${level}-${nodeId}`}
              nodeId={nodeId}
              openId={path[level]?.id ?? null}
              parentLabel={level === 0 ? null : formatPostAuthor(path[level - 1]!, t)}
              onOpen={(reply) => openAt(level, reply)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ReplyLevelList({
  nodeId,
  openId,
  parentLabel,
  onOpen,
}: {
  nodeId: string;
  openId: string | null;
  parentLabel: string | null;
  onOpen: (reply: Post) => void;
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  const { authFetch } = useAuth();
  const channel = useFeedChannel();
  // A listed reply is kept only if it says it answers this post, and is read as a post of the channel on
  // screen. Its sealed words then open only if they name this post.
  const q = useQuery({
    queryKey: ['post-replies', channel, nodeId],
    queryFn: () => getReplies(authFetch, nodeId).then((rs) => rs.filter((r) => r.replyTo?.id === nodeId).map((r) => inChannel(r, channel))),
  });
  const replies = q.data ?? [];
  const seek = useSeekPostContext();
  const listRef = useRef<HTMLDivElement>(null);

  const jumpToReply = (reply: Post) => {
    if (jumpToPost(reply.id)) return;
    if (seek && outsideLoadedRange(listRef.current, reply.createdAt)) {
      seek({ id: reply.id, createdAt: reply.createdAt });
    }
  };

  return (
    <div ref={listRef} className={parentLabel != null ? 'border-t border-border/40 pt-2' : undefined}>
      {parentLabel != null && (
        <div className="text-[11px] text-teal mb-1 flex items-center gap-1">
          <Mark name="forwardArrow" className="h-3.5 w-auto shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t('feed.repliesToLabel', { author: parentLabel })}</span>
        </div>
      )}
      {q.isPending ? (
        <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyLoading')}</div>
      ) : q.isError ? (
        <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyGone')}</div>
      ) : (
        <div className="flex flex-col gap-1">
          {replies.map((reply) => {
            const open = openId === reply.id;
            const openable = (reply.replyCount ?? 0) > 0;
            return (
              <div
                key={reply.id}
                className={`rounded border pl-2 pr-1.5 py-1.5 ${open ? 'border-teal/60 bg-teal/10' : 'border-border/50 bg-surface/40'}`}
              >
                <div className="flex items-center gap-1 mb-0.5">
                  <span className="text-[11px] text-muted min-w-0 flex-1 truncate">
                    {formatPostAuthor(reply, t)} · {shortWhen(reply.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToReply(reply)}
                    title={t('feed.replyJumpToThis')}
                    aria-label={t('feed.replyJumpToThis')}
                    className="mark-lift shrink-0 inline-flex items-center justify-center bg-transparent border-0 p-0.5 cursor-pointer"
                  >
                    <Mark name="chevronEndDown" className="h-5 w-auto" />
                  </button>
                </div>
                <div className="text-[13px] [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {reply.type === 'poll' ? t('feed.replyQuotedPoll', { question: pollShown(reply, t).question ?? '' }) : <Linkify text={postDisplayText(reply, t)} />}
                </div>
                <QuoteSealNote post={reply} />
                {openable && (
                  <button
                    type="button"
                    onClick={() => onOpen(reply)}
                    aria-expanded={open}
                    title={t(open ? 'feed.repliesCollapseTooltip' : 'feed.repliesExpandTooltip')}
                    className={`mt-1 w-full flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] cursor-pointer ${open ? 'border-teal/60 bg-teal/15 text-text font-semibold' : 'border-border/50 bg-transparent text-muted hover:bg-border/5'}`}
                  >
                    <Mark name="forwardArrow" className="h-3.5 w-auto shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-left">{t('feed.repliesCount', { count: reply.replyCount ?? 0 })}</span>
                    {open ? (
                      <Mark name="chevronUp" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
                    ) : (
                      <Mark name="chevronDown" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
                    )}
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
