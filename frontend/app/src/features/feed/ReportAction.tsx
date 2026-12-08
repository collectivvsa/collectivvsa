// Report, in the menu of a post that is not the reader's own: a reason and an optional note, sent for the
// operators to review.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, Field } from '../../components/ui';
import { PostActionButton } from './PostActionButton';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { reportPost, type ReportReason } from '../../api/posts';
import { invalidateAllPostLists } from '../../api/postsCache';
import { openedText, useOpenedTexts } from '../../crypto/openedTexts';
import { postBinding, postWords } from '../../crypto/postBinding';
import type { TextBinding, TextChannel, TextPurpose } from '../../crypto/postText';
import type { Post } from '../../api/types';

const REASONS: ReportReason[] = ['illegal_csam', 'illegal_other', 'harassment', 'copyright', 'spam', 'other'];

// A sealed post is reported with its words as this app opened them, and the key that lets the server check
// them against the post's franking tag. A post that has not opened here offers no Report.
export interface SealedContent {
  text: string;
  purpose: TextPurpose;
  binding: TextBinding;
  frankingTag: string;
  channel?: TextChannel;
}

export function sealedTextOf(
  post: Pick<Post, 'authorType' | 'authorHandle' | 'replyTo' | 'content' | 'frankingTag'> & {
    textSealed?: true; type?: string; question?: string | null; audience?: Post['audience']; authorKey?: string | null;
  },
): SealedContent | undefined {
  if (!post.textSealed) return undefined;
  const frankingTag = post.frankingTag ?? '';
  const channel = post.audience ?? 'all';
  if (post.type === 'poll') return { text: post.question ?? '', purpose: 'poll-question', binding: postBinding(post), frankingTag, channel };
  const { purpose, binding } = postWords(post);
  return { text: post.content ?? '', purpose, binding, frankingTag, channel };
}

let reportingPostId: string | null = null;
const reportingListeners = new Set<() => void>();

function setReportingPostId(id: string | null): void {
  if (reportingPostId === id) return;
  reportingPostId = id;
  for (const listener of reportingListeners) listener();
}

function subscribeReporting(listener: () => void): () => void {
  reportingListeners.add(listener);
  return () => {
    reportingListeners.delete(listener);
  };
}

export function useReportingPostId(): string | null {
  return useSyncExternalStore(subscribeReporting, () => reportingPostId, () => null);
}

export function offersReport(post: Pick<Post, 'id' | 'iReported'>, reportingId: string | null): boolean {
  return !post.iReported || reportingId === post.id;
}

export function ReportAction({
  postId,
  sealedContent,
  reported = false,
}: {
  postId: string;
  sealedContent?: SealedContent;
  reported?: boolean;
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  const opened = sealedContent !== undefined
    ? openedText(sealedContent.text, sealedContent.purpose, sealedContent.binding, sealedContent.frankingTag, sealedContent.channel)
    : null;
  const reportedText = opened?.state === 'open' ? opened.text : undefined;
  const frankingKey = opened?.state === 'open' ? opened.frankingKey : undefined;
  // What is sent is the text as it read when the dialog opened, so words swapped in later are never sent
  // as this reader's copy.
  const [reportedAtOpen, setReportedAtOpen] = useState<{ text: string; frankingKey?: string } | undefined>(undefined);
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('illegal_other');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      if (reportingPostId === postId) setReportingPostId(null);
    },
    [postId],
  );

  const submit = useMutation({
    mutationFn: () =>
      reportPost(authFetch, postId, {
        reason,
        note: note.trim() || undefined,
        ...(sealedContent !== undefined && reportedAtOpen !== undefined
          ? { reportedText: reportedAtOpen.text, ...(reportedAtOpen.frankingKey ? { frankingKey: reportedAtOpen.frankingKey } : {}) }
          : {}),
      }),
    onSuccess: () => {
      setDone(true);
      setError('');
      invalidateAllPostLists(queryClient);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'too_many_open_reports') {
        setError(t('report.tooManyOpen'));
      } else if (err instanceof ApiError && err.code === 'too_many_requests') {
        setError(t('report.tooManyRecent'));
      } else {
        setError(err instanceof ApiError ? t('report.errorGeneric', { code: err.code }) : String(err));
      }
    },
  });

  function close() {
    if (submit.isPending) return;
    setOpen(false);
    if (reportingPostId === postId) setReportingPostId(null);
    setTimeout(() => {
      setDone(false);
      setNote('');
      setReason('illegal_other');
      setError('');
    }, 0);
  }

  if (sealedContent !== undefined && reportedText === undefined) return null;

  return (
    <>
      {!reported && (
      <PostActionButton
        action="report"
        mark="report"
        fill="var(--mark-fill-cream)"
        tertiaryFill="var(--color-gold)"
        label={t('report.reportCta')}
        tooltip={t('report.reportCtaTooltip')}
        onClick={() => {
          setReportedAtOpen(reportedText === undefined ? undefined : { text: reportedText, frankingKey });
          setReportingPostId(postId);
          setOpen(true);
        }}
      />
      )}
      <Dialog open={open} onClose={close}>
        {done ? (
          <div>
            <div className="font-display text-base font-semibold mb-2">{t('report.thanksHeading')}</div>
            <p className="text-muted text-[13px] mb-4">{t('report.thanksBody')}</p>
            <Button onClick={close}>{t('report.closeCta')}</Button>
          </div>
        ) : (
          <div>
            <div className="font-display text-base font-semibold mb-1">{t('report.heading')}</div>
            <p className="text-muted text-[13px] mb-3">{t('report.intro')}</p>
            <fieldset className="mb-3">
              <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
                {t('report.reasonLabel')}
              </legend>
              <div className="flex flex-col gap-1.5">
                {REASONS.map((r) => (
                  <label key={r} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="radio" name="report-reason" checked={reason === r} onChange={() => setReason(r)} />
                    {t(`report.reason.${r}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            {reason === 'copyright' && (
              <p role="note" className="text-muted text-[12px] leading-snug mb-3 -mt-1">
                {t('report.copyrightNotice')}
              </p>
            )}
            <Field label={t('report.noteLabel')} htmlFor="report-note">
              <textarea
                id="report-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={1000}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                placeholder={t('report.notePlaceholder')}
              />
            </Field>
            <p className="text-muted text-[11px] mb-3">{t('report.identityWarning')}</p>
            {error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                {error}
              </div>
            )}
            <div className="flex gap-3">
              <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
                {submit.isPending ? t('report.submitCtaBusy') : t('report.submitCta')}
              </Button>
              <Button variant="ghost" onClick={close} disabled={submit.isPending}>
                {t('report.cancelCta')}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
