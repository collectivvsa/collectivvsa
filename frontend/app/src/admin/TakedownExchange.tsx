// On the report case of a withheld post: the conversation with that post's author, which operators read
// and answer. It is kept apart from the reporters' conversation, and the author's messages are labelled as
// theirs.
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../components/ui';
import { useAdminAuth } from './AdminAuthContext';
import { describeError } from '../api/client';
import { fetchReportTakedown, replyToTakedownAuthor } from '../api/admin';
import { formatTime } from '../i18n/dates';
import { useCaseLog } from './caseLog';

export const TAKEDOWN_LOOK_EVERY_MS = 60_000;

export function TakedownExchange({ ref: reportRef }: { ref: string }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const fetchPage = useCallback((before?: string) => fetchReportTakedown(adminFetch, reportRef, before), [adminFetch, reportRef]);
  const log = useCaseLog(['admin', 'reports', reportRef, 'takedown'], fetchPage, { refetchInterval: TAKEDOWN_LOOK_EVERY_MS });

  const answer = useMutation({
    mutationFn: (body: string) => replyToTakedownAuthor(adminFetch, reportRef, body),
    onSuccess: () => {
      setDraft('');
      setError('');
      setSent(true);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'reports', reportRef, 'takedown'] });
    },
    onError: (err) => {
      setSent(false);
      setError(describeError(t, err, 'reports.admin.takedownError'));
    },
  });

  const messages = log.messages;

  return (
    <div className="border-t-2 border-border/60 pt-3 mt-3 mb-4">
      <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">
        {t('reports.admin.takedownHeading')}
      </div>
      <p className="text-muted text-[12px] leading-snug mb-2">{t('reports.admin.takedownNote')}</p>

      {log.hasEarlier && (
        <Button variant="secondary" className="mb-2" onClick={() => void log.loadEarlier()} disabled={log.loadingEarlier}>
          {log.loadingEarlier ? t('reports.admin.loadingMore') : t('data.loadEarlier')}
        </Button>
      )}
      {messages.length > 0 && (
        <ul className="flex flex-col gap-1.5 mb-3">
          {messages.map((m) => (
            <li
              key={m.id}
              className={`text-sm whitespace-pre-wrap break-words border-l-2 pl-2 ${
                m.senderRole === 'admin' ? 'border-gold' : 'border-red'
              }`}
            >
              <span className="font-mono text-[10px] uppercase tracking-wide text-muted mr-2">
                {m.senderRole === 'admin' ? t('reports.admin.followupFromTeam') : t('reports.admin.takedownFromAuthor')}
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
        aria-label={t('reports.admin.takedownHeading')}
        placeholder={t('reports.admin.takedownPlaceholder')}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical mb-2"
      />
      {sent && <div className="text-success-fg text-[12px] mb-2">{t('reports.admin.takedownSent')}</div>}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-3 py-2 mb-2 text-sm">
          {error}
        </div>
      )}
      <Button onClick={() => answer.mutate(draft.trim())} disabled={!draft.trim() || answer.isPending}>
        {answer.isPending ? t('reports.admin.takedownSendingCta') : t('reports.admin.takedownSendCta')}
      </Button>
    </div>
  );
}
