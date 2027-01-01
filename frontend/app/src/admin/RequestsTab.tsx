// The operator console's Requests tab: the server's calls from its log, a page at a time with runs of the
// same call folded into one line, what signed-in members and organizers did, counted per hour, and how much
// the website sent each hour.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field } from '../components/ui';
import { Mark } from '../components/marks';
import { fetchRequestHours, fetchRequestLog, fetchSiteDownloads, type RequestLogAnswer, type RequestLogRow } from '../api/admin';
import { formatDateTime, formatNumber, formatTime } from '../i18n/dates';
import { useAdminAuth } from './AdminAuthContext';
import { scrollToSection } from './revealOnScreen';

const FOLD_GAP_MS = 60_000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type LogLine =
  | { kind: 'row'; row: RequestLogRow }
  | { kind: 'burst'; call: string; status: number; unmatched: boolean; count: number; newest: string; oldest: string };

// Folds a run of the same call with the same answer, each within a minute of the next, into one line.
export function foldBursts(rows: RequestLogRow[]): LogLine[] {
  const out: LogLine[] = [];
  let run: RequestLogRow[] = [];
  const close = () => {
    const first = run[0];
    const last = run[run.length - 1];
    if (first && last && run.length === 1) out.push({ kind: 'row', row: first });
    else if (first && last) {
      out.push({
        kind: 'burst',
        call: first.call,
        status: first.status,
        unmatched: first.unmatched,
        count: run.length,
        newest: first.time,
        oldest: last.time,
      });
    }
    run = [];
  };
  for (const row of rows) {
    const previous = run[run.length - 1];
    const continues =
      previous !== undefined &&
      previous.call === row.call &&
      previous.status === row.status &&
      Date.parse(previous.time) - Date.parse(row.time) <= FOLD_GAP_MS;
    if (!continues) close();
    run.push(row);
  }
  close();
  return out;
}

const STAMP: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' };
const SPAN_START: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
const SPAN_END: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
const ANSWERS: RequestLogAnswer[] = ['all', 'errors', '4xx', '5xx'];
const ANSWER_LABEL: Record<RequestLogAnswer, string> = {
  all: 'requestLog.answerAll',
  errors: 'requestLog.answerErrors',
  '4xx': 'requestLog.answer4xx',
  '5xx': 'requestLog.answer5xx',
};

const MB = 1_048_576;
const FIRST_VISIT_BYTES = 2.1 * MB;

const cell = 'px-2 py-1.5 align-top';
const head = 'px-2 py-1.5 text-left font-semibold text-muted text-[12px] uppercase tracking-wide';

const SECTIONS = [
  { id: 'requests-calls', heading: 'requestLog.callsHeading', jump: 'requestLog.jumpCalls' },
  { id: 'requests-activity', heading: 'requestLog.hourlyHeading', jump: 'requestLog.jumpActivity' },
  { id: 'requests-downloads', heading: 'requestLog.downloadsHeading', jump: 'requestLog.jumpDownloads' },
] as const;

function SectionHeading({ id }: { id: (typeof SECTIONS)[number]['id'] }) {
  const { t } = useTranslation();
  const here = SECTIONS.findIndex((s) => s.id === id);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-4">
      <h2 id={id} tabIndex={-1} className="font-display text-lg font-semibold scroll-mt-4">
        {t(SECTIONS[here]!.heading)}
      </h2>
      <div className="flex flex-wrap items-center gap-x-4">
        {SECTIONS.map((s, i) =>
          i === here ? null : (
            <button
              key={s.id}
              type="button"
              onClick={() => scrollToSection(s.id)}
              title={t('requestLog.jumpTo', { section: t(s.heading) })}
              className="mark-host inline-flex items-center gap-1.5 bg-transparent border-none text-muted text-[13px] cursor-pointer hover:text-text px-0 py-1"
            >
              <Mark name={i < here ? 'chevronEndUp' : 'chevronEndDown'} className="h-5 w-auto shrink-0" fill="var(--color-gold)" />
              {t(s.jump)}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

export function RequestsTab() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState<RequestLogAnswer>('all');
  const [includeConsole, setIncludeConsole] = useState(false);
  const [includeUptime, setIncludeUptime] = useState(false);

  const log = useInfiniteQuery({
    queryKey: ['admin', 'request-log', answer, includeConsole, includeUptime],
    queryFn: async ({ pageParam }) => {
      const from = pageParam?.from ?? new Date(Date.now() - WEEK_MS).toISOString();
      const page = await fetchRequestLog(adminFetch, {
        answer,
        operator: includeConsole,
        uptime: includeUptime,
        from,
        pageToken: pageParam?.token ?? null,
      });
      return { ...page, from };
    },
    initialPageParam: null as { from: string; token: string } | null,
    getNextPageParam: (last) => (last.nextPageToken ? { from: last.from, token: last.nextPageToken } : null),
    retry: false,
  });
  const hours = useQuery({
    queryKey: ['admin', 'request-log', 'hourly'],
    queryFn: () => fetchRequestHours(adminFetch),
    refetchInterval: 5 * 60_000,
    retry: false,
  });

  const downloads = useQuery({
    queryKey: ['admin', 'request-log', 'downloads'],
    queryFn: () => fetchSiteDownloads(adminFetch),
    refetchInterval: 5 * 60_000,
    retry: false,
  });

  const lines = useMemo(() => foldBursts((log.data?.pages ?? []).flatMap((page) => page.rows)), [log.data]);
  const span = (from: string, to: string) =>
    t('requestLog.span', { from: formatDateTime(from, SPAN_START), to: formatTime(to, SPAN_END) });
  const megabytes = (bytes: number) =>
    formatNumber(bytes / MB, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const burst = (count: number, from: string, to: string) =>
    t('requestLog.burst', { count, n: formatNumber(count), from: formatDateTime(from, SPAN_START), to: formatTime(to, SPAN_END) });
  const took = (ms: number | null) =>
    ms === null ? '' : formatNumber(ms, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' });
  const callCell = (call: string, unmatched: boolean) => (
    <span className="font-mono text-[12px] break-words">
      {call.split('/').map((part, i) => (i === 0 ? part : [<wbr key={i} />, `/${part}`]))}
      {unmatched && (
        <span className="block sm:inline sm:ml-2 font-body text-muted text-[11px] whitespace-nowrap">{t('requestLog.unmatched')}</span>
      )}
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('requestLog.intro')}
      </div>

      <SectionHeading id="requests-calls" />
      <div className="flex flex-wrap items-end gap-4">
        <Field label={t('requestLog.colAnswer')} htmlFor="request-log-answer">
          <select
            id="request-log-answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value as RequestLogAnswer)}
            className="font-body bg-bg border border-border text-text px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold"
          >
            {ANSWERS.map((a) => (
              <option key={a} value={a}>
                {t(ANSWER_LABEL[a])}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-[14px] pb-2 cursor-pointer">
          <input type="checkbox" checked={includeConsole} onChange={(e) => setIncludeConsole(e.target.checked)} />
          {t('requestLog.includeConsole')}
        </label>
        <label className="flex items-center gap-2 text-[14px] pb-2 cursor-pointer">
          <input type="checkbox" checked={includeUptime} onChange={(e) => setIncludeUptime(e.target.checked)} />
          {t('requestLog.includeUptime')}
        </label>
        <Button
          variant="secondary"
          className="mb-1"
          onClick={() => void queryClient.resetQueries({ queryKey: ['admin', 'request-log'] })}
        >
          {t('admin.dashboard.refresh')}
        </Button>
      </div>

      {log.isLoading ? (
        <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>
      ) : !log.data ? (
        <p role="alert" className="text-danger-fg text-sm">
          {t('requestLog.readFailed')}
        </p>
      ) : (
        <>
          {lines.length === 0 ? (
            <p className="text-muted text-sm">{t('requestLog.empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse" data-testid="request-log">
                <thead>
                  <tr className="border-b border-border">
                    <th className={head}>{t('requestLog.colTime')}</th>
                    <th className={head}>{t('requestLog.colCall')}</th>
                    <th className={head}>{t('requestLog.colAnswer')}</th>
                    <th className={head}>{t('requestLog.colTook')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, i) =>
                    line.kind === 'row' ? (
                      <tr key={`${line.row.time}-${i}`} className="border-b border-border/40">
                        <td className={`${cell} sm:whitespace-nowrap`}>{formatDateTime(line.row.time, STAMP)}</td>
                        <td className={cell}>{callCell(line.row.call, line.row.unmatched)}</td>
                        <td className={cell}>{line.row.status}</td>
                        <td className={`${cell} whitespace-nowrap text-muted`}>{took(line.row.tookMs)}</td>
                      </tr>
                    ) : (
                      <tr key={`${line.newest}-${i}`} className="border-b border-border/40 bg-surface">
                        <td className={cell}>{burst(line.count, line.oldest, line.newest)}</td>
                        <td className={cell}>{callCell(line.call, line.unmatched)}</td>
                        <td className={cell}>{line.status}</td>
                        <td className={cell} />
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
          {log.isError && (
            <p role="alert" className="text-danger-fg text-sm">
              {t('requestLog.readFailed')}
            </p>
          )}
          {log.hasNextPage && (
            <div>
              <Button variant="secondary" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
                {t('requestLog.loadOlder')}
              </Button>
            </div>
          )}
        </>
      )}

      <SectionHeading id="requests-activity" />
      {hours.isLoading ? (
        <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>
      ) : hours.isError ? (
        <p role="alert" className="text-danger-fg text-sm">
          {t('requestLog.readFailed')}
        </p>
      ) : (hours.data ?? []).length === 0 ? (
        <p className="text-muted text-sm">{t('requestLog.empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse" data-testid="request-hours">
            <thead>
              <tr className="border-b border-border">
                <th className={head}>{t('requestLog.colTime')}</th>
                <th className={head}>{t('requestLog.colCall')}</th>
                <th className={head}>{t('requestLog.colAnswer')}</th>
              </tr>
            </thead>
            <tbody>
              {(hours.data ?? []).flatMap((h) => {
                const end = new Date(Date.parse(h.hour) + 3_600_000).toISOString();
                return h.rows.map((row) => (
                  <tr key={`${h.hour}-${row.call}-${row.answer}`} className="border-b border-border/40">
                    <td className={cell}>{burst(row.count, h.hour, end)}</td>
                    <td className={cell}>{callCell(row.call, false)}</td>
                    <td className={cell}>{row.answer}</td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      )}

      <SectionHeading id="requests-downloads" />
      <p className="text-muted text-[13px] m-0">{t('requestLog.downloadsNote')}</p>
      {downloads.isLoading ? (
        <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>
      ) : downloads.isError ? (
        <p role="alert" className="text-danger-fg text-sm">
          {t('requestLog.downloadsFailed')}
        </p>
      ) : (downloads.data ?? []).length === 0 ? (
        <p className="text-muted text-sm">{t('requestLog.downloadsEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse" data-testid="site-downloads">
            <thead>
              <tr className="border-b border-border">
                <th className={head}>{t('requestLog.colTime')}</th>
                <th className={head}>{t('requestLog.colDownloaded')}</th>
                <th className={head}>{t('requestLog.colVisits')}</th>
              </tr>
            </thead>
            <tbody>
              {(downloads.data ?? []).map((h) => {
                const to = h.partial ? new Date().toISOString() : new Date(Date.parse(h.hour) + 3_600_000).toISOString();
                return (
                  <tr key={h.hour} className="border-b border-border/40">
                    <td className={cell}>{span(h.hour, to)}</td>
                    <td className={`${cell} whitespace-nowrap`}>{megabytes(h.bytes)}</td>
                    <td className={cell}>{formatNumber(Math.round(h.bytes / FIRST_VISIT_BYTES))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
