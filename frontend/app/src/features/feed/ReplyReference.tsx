// The "In reply to" row on a reply. It can take the reader to the parent post, or show the parent above
// the reply, opened on this device.
import { pollShown } from './sealedPoll';
import { useEffect, useRef, useState } from 'react';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useAuth } from '../../auth/AuthContext';
import { getPost } from '../../api/posts';
import { formatPostAuthor } from './formatAuthor';
import { postDisplayText } from './automatedAnnouncement';
import { Linkify } from '../../components/Linkify';
import { COLLAPSE_AFTER_MS, getScrollParent, jumpToPost, outsideLoadedRange, shortWhen } from './threadView';
import { useSeekPostContext } from './useSeekPost';
import type { ReplyRef } from '../../api/types';
import { useOpenedNames } from '../../crypto/openedNames';
import { inChannel } from '../../api/posts';
import { useFeedChannel } from './feedChannel';
import { QuoteSealNote } from '../e2ee/PostSealNote';

export function ReplyReference({
  replyTo,
  initiativeId,
  reserveCorner = false,
  autoCollapse = false,
}: {
  replyTo: ReplyRef;
  initiativeId: string;
  reserveCorner?: boolean;
  autoCollapse?: boolean;
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  const { authFetch } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const seek = useSeekPostContext();
  const jumpToParent = () => {
    if (jumpToPost(replyTo.id)) return;
    const elsewhere = outsideLoadedRange(containerRef.current, replyTo.createdAt);
    if (seek && elsewhere) seek({ id: replyTo.id, createdAt: replyTo.createdAt }, () => setExpanded(true));
    else setExpanded(true);
  };

  // The parent is fetched only when it is shown, and is read as a post of the channel on screen, whatever
  // channel the server names for it.
  const channel = useFeedChannel();
  const parentQuery = useQuery({
    queryKey: ['post', channel, replyTo.id],
    queryFn: () => getPost(authFetch, replyTo.id).then((p) => inChannel(p, channel)),
    enabled: expanded,
  });

  useEffect(() => {
    if (!autoCollapse || !expanded) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const target = el.closest('[id^="post-"]') ?? el;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) {
          timer = setTimeout(() => setExpanded(false), COLLAPSE_AFTER_MS);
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

  useOpenedNames();
  const author = formatPostAuthor({ authorType: replyTo.authorType, authorUsername: replyTo.authorUsername, authorName: replyTo.authorName, authorHandle: replyTo.authorHandle }, t);
  const parent = parentQuery.data;

  return (
    <div ref={containerRef}>
      {expanded && (
        <div className="mb-1">
          {parentQuery.isPending ? (
            <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyLoading')}</div>
          ) : parentQuery.isError || !parent ? (
            <div className="text-muted text-[11px] italic px-1 py-0.5">{t('feed.replyGone')}</div>
          ) : (
            <>
              {parent.replyTo && (
                <ReplyReference replyTo={parent.replyTo} initiativeId={initiativeId} reserveCorner={reserveCorner} />
              )}
              <div className="rounded border border-border/50 bg-surface/40 px-2 py-1.5">
                <div className="text-[11px] text-muted mb-0.5">
                  {formatPostAuthor(parent, t)} · {shortWhen(parent.createdAt)}
                </div>
                <div className="text-[13px] [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {parent.type === 'poll' ? t('feed.replyQuotedPoll', { question: pollShown(parent, t).question ?? '' }) : <Linkify text={postDisplayText(parent, t)} />}
                </div>
                <QuoteSealNote post={parent} />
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
          className="min-w-0 flex-1 flex items-center gap-1 rounded border border-border/50 bg-transparent px-1.5 py-0.5 text-[11px] text-muted hover:bg-border/5 cursor-pointer"
        >
          <Mark name="replyArrow" className="h-3.5 w-auto shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{t('feed.replyingToRef', { author, when: shortWhen(replyTo.createdAt) })}</span>
          {expanded ? (
            <Mark name="chevronUp" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
          ) : (
            <Mark name="chevronDown" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
          )}
        </button>
        <button
          type="button"
          onClick={jumpToParent}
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
