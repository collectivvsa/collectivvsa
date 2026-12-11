// On a report case: asks every member who reported the post the same question and shows the answers
// merged. Each reply shows only whether the team or a reporter wrote it, so reporters cannot be told
// apart.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../components/ui';
import { useAdminAuth } from './AdminAuthContext';
import { describeError } from '../api/client';
import { askReporters, fetchReportFollowup } from '../api/admin';
import { formatTime } from '../i18n/dates';
import { useCaseLog } from './caseLog';

export function ReportFollowup({
  ref: reportRef,
  replies,
  onSeen,
}: {
  ref: string;
  replies: number;
  onSeen: () => void;
}) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(replies > 0);
  useEffect(() => {
    if (open) onSeen();
  }, [open, onSeen]);
  const [watching, setWatching] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState<number | null>(null);

  const fetchPage = useCallback((before?: string) => fetchReportFollowup(adminFetch, reportRef, before), [adminFetch, reportRef]);
  const followup = useCaseLog(['admin', 'reports', reportRef, 'followup'], fetchPage, {
    enabled: open,
    refetchInterval: watching ? 20_000 : false,
  });

  // Sends only the question text. The answer is a count of conversations reached, never which ones.
  const ask = useMutation({
    mutationFn: (body: string) => askReporters(adminFetch, reportRef, body),
    onSuccess: (res) => {
      setWatching(true);
      setDraft('');
      setError('');
      setSent(res.delivered);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'reports', reportRef, 'followup'] });
    },
    onError: (err) => {
      setSent(null);
      setError(describeError(t, err, 'reports.admin.followupError'));
    },
  });

  const messages = followup.messages;

  if (!open) {
    return (
      <Button
        variant="secondary"
        className="mb-3"
        onClick={() => {
          setOpen(true);
          setWatching(true);
        }}
      >
        {t('reports.admin.followupOpenCta')}
      </Button>
    );
  }

  return (
    <div className="border-t-2 border-border/60 pt-3 mt-3 mb-4">
      <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">
        {t('reports.admin.followupHeading')}
      </div>
      <p className="text-muted text-[12px] leading-snug mb-2">{t('reports.admin.followupNote')}</p>

      {followup.hasEarlier && (
        <Button variant="secondary" className="mb-2" onClick={() => void followup.loadEarlier()} disabled={followup.loadingEarlier}>
          {followup.loadingEarlier ? t('reports.admin.loadingMore') : t('data.loadEarlier')}
        </Button>
      )}
      {messages.length > 0 && (
        <ul className="flex flex-col gap-1.5 mb-3">
          {messages.map((m) => (
            <li
              key={m.id}
              className={`text-sm whitespace-pre-wrap break-words border-l-2 pl-2 ${
                m.senderRole === 'admin' ? 'border-gold' : 'border-border'
              }`}
            >
              <span className="font-mono text-[10px] uppercase tracking-wide text-muted mr-2">
                {m.senderRole === 'admin' ? t('reports.admin.followupFromTeam') : t('reports.admin.followupFromReporter')}
                {' · '}
                {formatTime(m.createdAt)}
              </span>
              {m.body}
            </li>
          ))}
        </ul>
      )}

      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={3}
        maxLength={4000}
        aria-label={t('reports.admin.followupHeading')}
        placeholder={t('reports.admin.followupPlaceholder')}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical mb-2"
      />
      {sent !== null && (
        <div className="text-success-fg text-[12px] mb-2">{t('reports.admin.followupSent', { count: sent })}</div>
      )}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-3 py-2 mb-2 text-sm">
          {error}
        </div>
      )}
      <div className="flex gap-2">
        <Button onClick={() => ask.mutate(draft.trim())} disabled={!draft.trim() || ask.isPending}>
          {ask.isPending ? t('reports.admin.followupAskingCta') : t('reports.admin.followupAskCta')}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          {t('reports.admin.followupCloseCta')}
        </Button>
      </div>
    </div>
  );
}
