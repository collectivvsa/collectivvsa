// Participation over time, for every member: each ended poll, meeting, strike and structure test with how
// many took part, never who, and this week's count of organizing conversations, from meetings marked held.
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Card } from '../../components/ui';
import { NoteMark, type NoteMarkName } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { getParticipation, getParticipationEarlier } from '../../api/initiatives';
import { useWindowedPages, type FetchedPage } from '../../api/windowedPages';
import type { ParticipationEntry } from '../../api/types';
import { formatDate, formatNumber } from '../../i18n/dates';
import { useWorkforceSize } from '../workforce/useWorkforceSize';
import { VerifiedMark, VerifiedOnlyTip } from '../verified/verified';

const KIND_MARK: Record<ParticipationEntry['kind'], NoteMarkName> = {
  poll: 'chart',
  meeting: 'pin',
  strike: 'flag',
  test: 'tally',
};
const ROW_KEY: Record<ParticipationEntry['kind'], { of: string; plain: string }> = {
  poll: { of: 'participation.rowPoll', plain: 'participation.rowPollPlain' },
  meeting: { of: 'participation.rowMeeting', plain: 'participation.rowMeetingPlain' },
  strike: { of: 'participation.rowStrike', plain: 'participation.rowStrikePlain' },
  test: { of: 'participation.rowTest', plain: 'participation.rowTestPlain' },
};

function newestFirst(page: { entries: ParticipationEntry[]; earlier?: string | null }): FetchedPage<ParticipationEntry> {
  return { rows: [...page.entries].reverse(), cursor: page.earlier ?? null, hasMore: Boolean(page.earlier) };
}

export function ParticipationCard({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const size = useWorkforceSize(initiativeId);
  const query = useQuery({
    queryKey: ['participation', initiativeId],
    queryFn: () => getParticipation(authFetch, initiativeId),
  });
  const first = useMemo(() => (query.data ? newestFirst(query.data) : null), [query.data]);
  const fetchPage = useCallback(
    async (cursor: string | null) =>
      newestFirst(cursor ? await getParticipationEarlier(authFetch, initiativeId, cursor) : await getParticipation(authFetch, initiativeId)),
    [authFetch, initiativeId],
  );
  const w = useWindowedPages(first, fetchPage);
  const entries = w.rows;

  function rowText(e: ParticipationEntry): string {
    const date = formatDate(new Date(e.endedAt));
    return size ? t(ROW_KEY[e.kind].of, { date, count: e.count, size }) : t(ROW_KEY[e.kind].plain, { date, count: e.count });
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('participation.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('participation.intro')}</p>
        </div>
        <NoteMark
          name="chart"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('chart')}
        />
      </div>
      {query.isSuccess && query.data.entries.length === 0 && <p className="text-muted text-sm">{t('participation.empty')}</p>}
      {(w.hasEarlier || w.trailTruncated) && (
        <div className="flex justify-center mb-2">
          {w.hasEarlier ? (
            <PageButton label={t('data.loadEarlier')} busy={w.loading === 'earlier'} disabled={w.loading !== null} onClick={w.loadEarlier} />
          ) : (
            <PageButton label={t('data.backToStart')} busy={false} disabled={w.loading !== null} onClick={w.reset} />
          )}
        </div>
      )}
      {entries.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-testid="participation-list">
          {entries.map((e, i) => (
            <li key={`${e.endedAt}-${i}`} className="flex items-center gap-2 text-sm">
              <NoteMark name={KIND_MARK[e.kind]} fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" size={22} className="shrink-0" />
              <span>{rowText(e)}</span>
              {e.verifiedOnly && (
                <VerifiedOnlyTip line={t('verifiedEvents.badge')} triggerClassName="inline-flex shrink-0 leading-none">
                  <span className="inline-flex" data-testid="history-verified-only">
                    <VerifiedMark size={18} />
                  </span>
                </VerifiedOnlyTip>
              )}
            </li>
          ))}
        </ul>
      )}
      {w.hasMore && (
        <div className="flex justify-center mt-3">
          <PageButton label={t('data.loadMore')} busy={w.loading === 'more'} disabled={w.loading !== null} onClick={w.loadMore} />
        </div>
      )}
      {query.data && (
        <div className="mt-4 border-t border-border pt-3" data-testid="conversations">
          <p className="flex items-center gap-2 text-sm">
            <NoteMark name="bubble" fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" size={22} className="shrink-0" />
            <span>{t('conversations.thisWeek', { count: formatNumber(query.data.conversationsThisWeek ?? 0) })}</span>
          </p>
          <p className="text-muted text-[11px] mt-1">{t('conversations.fromMeetings')}</p>
        </div>
      )}
    </Card>
  );
}

function PageButton({ label, busy, disabled, onClick }: { label: string; busy: boolean; disabled: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
    >
      {busy ? t('data.loadingMore') : label}
    </button>
  );
}
