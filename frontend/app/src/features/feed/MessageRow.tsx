// One message in a chat: its author's name and avatar, their Stepping forward level and verified check as
// the server lists them for this reader, the body, any photo or PDF, and the post's menu. It sends nothing
// itself.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../components/avatars';
import { Mark } from '../../components/marks';
import { MARK_DETAIL_INK, NoteMark } from '../../components/noteMarks';
import { feedMarkPlacement, type FeedMarkName } from '../../components/feedMark';
import { Tip } from '../../components/ui/Tip';
import { PostImage } from './PostImage';
import { PostFile } from './PostFile';
import { ReplyReference } from './ReplyReference';
import { ReplyAlertMark } from './ReplyAlertMark';
import { useActiveTheme } from '../../themes/store';
import { RepliesRow } from './RepliesRow';
import type { ReplyRef } from '../../api/types';
import { formatDateTime } from '../../i18n/dates';
import { LevelMark, useLadderLevel } from '../ladder/ladderLevels';
import { useIsVerified, VerifiedCheck } from '../verified/verified';

function formatTimestamp(iso: string): string {
  return formatDateTime(iso, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const CATEGORY_DETAIL = MARK_DETAIL_INK;

const PAPER_YELLOW = '#ffd500';

const KIND_STYLE = {
  message: { mark: 'bubble', fill: '#bcc1c8', shadowHue: PAPER_YELLOW, label: 'feed.categoryMessage' },
  update: { mark: 'micHand', fill: '#9a4cfe', label: 'feed.categoryUpdate' },
  poll: { mark: 'ballot', closedMark: 'chart', fill: '#f5b301', label: 'feed.categoryPoll' },
  meeting: { mark: 'pin', fill: '#46d16f', label: 'feed.categoryMeeting' },
  strike: { mark: 'flag', fill: '#ff5d57', label: 'feed.categoryStrike' },
  test: { mark: 'tally', fill: '#a8b62e', label: 'majorityTest.mode' },
  reply: { mark: 'reply', fill: '#2fd4c0', shadowHue: PAPER_YELLOW, label: 'feed.categoryReply' },
  management: { mark: 'briefcase', fill: '#4a7dff', label: 'feed.categoryManagement' },
  win: { mark: 'thumbUp', fill: '#7fc531', label: 'feed.categoryWin' },
  whyIn: { mark: 'hand', fill: '#e055c8', label: 'feed.categoryWhyIn' },
} as const;

export type MessageKind = keyof typeof KIND_STYLE;

const NOTCH_CLIP = 'polygon(0 0, calc(100% - 32px) 0, calc(100% - 32px) 32px, 100% 32px, 100% 100%, 0 100%)';

const FALLOFF_TINT = '25%';

function noteShadow(own: boolean): {
  dx: number;
  dy: number;
  falloff: { dx: number; dy: number; blur: number } | null;
} {
  return own
    ? { dx: -2, dy: 4, falloff: { dx: -9, dy: 13, blur: 8.5 } }
    : { dx: 2, dy: 4, falloff: null };
}

export function MessageRow({
  kind,
  author,
  avatar,
  emblem,
  authorHandle,
  timestamp,
  badge,
  actions,
  meta,
  pollClosed = false,
  automated,
  own = false,
  footer,
  imageId,
  fileId,
  fileName,
  onReply,
  replyTo,
  initiativeId,
  postId,
  replyCount = 0,
  replyReferenceSlot,
  repliesRowSlot,
  replyAlert = false,
  replyAlertKind = 'reply',
  onDismissReplyAlert,
  children,
}: {
  kind: MessageKind;
  author: string;
  avatar?: string;
  emblem?: string | null;
  authorHandle?: string | null;
  timestamp: string;
  badge?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  pollClosed?: boolean;
  automated?: boolean;
  own?: boolean;
  footer?: ReactNode;
  imageId?: string;
  fileId?: string;
  fileName?: string | null;
  onReply?: () => void;
  replyTo?: ReplyRef | null;
  initiativeId?: string;
  postId?: string;
  replyCount?: number;
  replyReferenceSlot?: ReactNode;
  repliesRowSlot?: ReactNode;
  replyAlert?: boolean;
  replyAlertKind?: 'reply' | 'mention';
  onDismissReplyAlert?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const level = useLadderLevel(authorHandle);
  const verified = useIsVerified(authorHandle);
  const theme = useActiveTheme();
  const style = KIND_STYLE[kind];
  const { fill, label } = style;
  const shadowHue: string = 'shadowHue' in style ? style.shadowHue : fill;
  const markName: FeedMarkName =
    'closedMark' in style && pollClosed ? style.closedMark : style.mark;
  const { shift: markShift, reserve: markReserve } = feedMarkPlacement(theme.feedMarks, markName);
  const hasActions = actions != null;
  const { art, foldedCorner } = theme;
  const folded = hasActions && foldedCorner;
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!hasActions) setMenuOpen(false);
  }, [hasActions]);

  return (
    <div
      ref={rootRef}
      data-seen-at={timestamp}
      data-post-id={postId}
      data-post-kind={kind}
      className={`relative max-w-[85%] ${own ? 'self-end' : 'self-start'}${hasActions ? ' isolate' : ''}`}
      style={{
        ...(menuOpen ? { zIndex: 30 } : {}),
        ...(own
          ? ({
              '--note-shadow-faint': `color-mix(in srgb, color-mix(in srgb, ${shadowHue} ${FALLOFF_TINT}, var(--note-shadow-base)) var(--note-shadow-alpha), transparent)`,
            } as CSSProperties)
          : {}),
      }}
    >
      {folded && (
        <>
          {noteShadow(own).falloff && (
            <span
              aria-hidden="true"
              data-note-falloff=""
              className="pointer-events-none absolute z-[-1]"
              style={{
                top: `${noteShadow(own).falloff!.dy}px`,
                left: `${noteShadow(own).falloff!.dx}px`,
                width: '100%',
                height: '100%',
                filter: `blur(${noteShadow(own).falloff!.blur / 2}px)`,
              }}
            >
              <span
                data-note-falloff-ink=""
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'var(--note-shadow-faint)',
                  borderRadius: '2px',
                  clipPath: NOTCH_CLIP,
                }}
              />
            </span>
          )}
          <span
            aria-hidden="true"
            data-note-strike="ink"
            className="pointer-events-none absolute z-[-1]"
            style={{
              top: `${noteShadow(own).dy}px`,
              left: `${noteShadow(own).dx}px`,
              width: '100%',
              height: '100%',
              background: 'var(--color-border)',
              borderRadius: '2px',
              clipPath: NOTCH_CLIP,
            }}
          />
        </>
      )}
      <div
        className={`border-2 border-border rounded-sm p-2.5${
          folded
            ? ''
            : own
              ?
                ' shadow-[-2px_4px_0_var(--color-border),-9px_13px_8.5px_var(--note-shadow-faint)]'
              : ' shadow-[2px_4px_0_var(--color-border)]'
        }`}
        style={{
          backgroundColor: `var(--note-${kind})`,
          ...({ '--note-paper': `var(--note-${kind})` } as CSSProperties),
          ...(folded
            ? { clipPath: 'polygon(0 0, calc(100% - 32px) 0, 100% 32px, 100% 100%, 0 100%)' }
            : {}),
        }}
      >
      {replyReferenceSlot ?? (replyTo && initiativeId ? (
        <ReplyReference replyTo={replyTo} initiativeId={initiativeId} reserveCorner={hasActions} autoCollapse />
      ) : null)}
      <div className="flow-root">
      <div className="float-left mr-2.5 w-[64px] flex flex-col items-center gap-1">
        {avatar != null ? (
          <Avatar
            avatarKey={avatar}
            size={42}
            emblem={emblem}
            lowerLeft={level ? <LevelMark level={level.level} size={24} /> : undefined}
            upperLeft={verified ? <VerifiedCheck size={22} /> : undefined}
          />
        ) : (
          <div
            className="w-[42px] h-[42px] rounded-md bg-surface border border-border flex items-center justify-center"
            aria-hidden="true"
          >
            <NoteMark name={markName} fill={fill} detail={CATEGORY_DETAIL} shadow="var(--mark-shadow)" size={38} />
          </div>
        )}
        <Tip
          triggerLabel={t(label)}
          triggerTabIndex={-1}
          heading={t(label)}
          lines={[]}
          triggerClassName="relative block h-[42px] w-[42px] cursor-help border-0 bg-transparent p-0"
          triggerStyle={{ color: 'var(--mark-ink, var(--color-border))', marginBottom: `${markReserve}px` }}
          trigger={
            <span
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{ marginTop: `${markShift}px` }}
            >
              <NoteMark name={markName} fill={fill} detail={CATEGORY_DETAIL} shadow="var(--mark-shadow)" size={theme.feedMarks.frame} />
            </span>
          }
        />
      </div>
      <div className={`flex items-center gap-2 flex-wrap mb-1${hasActions ? ' pr-8' : ''}`}>
        <span>
          <span className="text-[13px] font-semibold">{author}</span>{' '}
          <span className="text-muted text-[11px] ml-1 whitespace-nowrap">{formatTimestamp(timestamp)}</span>
        </span>
        {automated && (
          <span
            className="inline-flex items-center gap-1 text-[9px] font-body font-bold uppercase tracking-wide text-muted border-2 border-border rounded-sm px-1.5 py-0.5"
            title={t('feed.automatedBadgeTooltip')}
          >
            <NoteMark
              name="bolt"
              className="mark-lit shrink-0"
              fill="var(--mark-quiet)"
              shadow="var(--mark-shadow)"
              size={19}
            />
            {t('feed.automatedBadge')}
            <span className="sr-only">{t('feed.automatedBadgeTooltip')}</span>
          </span>
        )}
        {badge}
      </div>
      <div className="[overflow-wrap:anywhere] text-[13px] leading-relaxed">{children}</div>
      {meta}
      {(imageId || (fileId && fileName)) && (
        <div className="flow-root">
          {imageId && <PostImage postId={imageId} />}
          {fileId && fileName && <PostFile postId={fileId} fileName={fileName} />}
        </div>
      )}
      {(onReply || footer) && (
        <div className="pt-2 after:block after:clear-right after:content-['']">
          {footer && <span className="inline-flex flex-wrap items-center gap-2 align-middle">{footer}</span>}
          {onReply && (
            <button
              type="button"
              onClick={onReply}
              title={t('feed.replyCtaTooltip')}
              aria-label={t('feed.replyCtaTooltip')}
              className="mark-lift float-right inline-flex items-center justify-center bg-transparent border-0 p-1 cursor-pointer"
            >
              <Mark name="replyArrow" className="h-5 w-auto" fill="var(--mark-action)" />
            </button>
          )}
        </div>
      )}
      </div>
      {repliesRowSlot ?? (postId && initiativeId && replyCount > 0 ? (
        <RepliesRow postId={postId} replyCount={replyCount} autoCollapse />
      ) : null)}
      </div>

      {hasActions && (
        <>
          <art.NoteFold kind={kind} />
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t('feed.postActionsLabel')}
            title={t('feed.postActionsLabel')}
            className="dogear-hit absolute bg-transparent border-0 p-0 cursor-pointer"
            style={{ top: 0, right: 0, width: '32px', height: '32px' }}
          />
          {menuOpen && (
            <div
              role="menu"
              className="absolute z-30 flex flex-col items-start gap-1.5 bg-surface border-2 border-border rounded-sm shadow-[3px_3px_0_var(--color-border)] px-3 py-2 whitespace-nowrap"
              style={{ top: '30px', right: '2px' }}
            >
              {actions}
            </div>
          )}
        </>
      )}

      {replyAlert && (
        <button
          type="button"
          onClick={onDismissReplyAlert}
          aria-label={t(replyAlertKind === 'mention' ? 'feed.mentionOfYouDismiss' : 'feed.replyToYouDismiss')}
          title={t(replyAlertKind === 'mention' ? 'feed.mentionOfYouDismiss' : 'feed.replyToYouDismiss')}
          className="note-clip-throb absolute z-20 -top-5 -left-5 h-11 w-11 text-red cursor-pointer"
        >
          <ReplyAlertMark />
        </button>
      )}
    </div>
  );
}
