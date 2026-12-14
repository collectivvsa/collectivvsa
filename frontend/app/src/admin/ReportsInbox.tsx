// The operator console's report queue. All reports of one post form one case under an opaque reference,
// with the reported text, the reasons and the reporters' notes, and opaque clusters by author and by
// group.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import type { TFunction } from 'i18next';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '../components/ui';
import { ApiError } from '../api/client';
import {
  fetchQueueCounts,
  getReportGroup,
  getReportStatus,
  listReports,
  listReportClusters,
  resolveReport,
  restoreWithheldReportPost,
  recordReportCounterNotice,
  unmuteReportedAuthor,
  removeReportedAuthor,
  setReportInitiativeFrozen,
  saveReportNote,
  type AdminReportCluster,
  type AdminReportGroup,
  type ReportEnforcementState,
  type ReportGroupStatus,
  type ReportReason,
} from '../api/admin';
import { AdminNote } from './AdminNote';
import { CopyLinkButton } from './CopyLinkButton';
import {
  authorClusterLink,
  extractReportRef,
  initiativeClusterLink,
  organizerClusterLink,
  reportTicketLink,
} from './deepLinks';
import { useAdminAuth } from './AdminAuthContext';
import { ReportFollowup } from './ReportFollowup';
import { TakedownExchange } from './TakedownExchange';
import { useFollowupSeen } from './followupSeen';
import { formatDate, formatDateTime } from '../i18n/dates';
import { restoreWindow } from './restoreWindow';
import { revealOpenedItem } from './revealOnScreen';

const REFETCH_MS = 15_000;
const REPORTS_PAGE = 100;
const MAX_QUEUE_PAGES = 3;

const STATUS_OPTIONS: ReportGroupStatus[] = ['open', 'recheck', 'escalated', 'resolved'];
const REASON_OPTIONS: ReportReason[] = ['illegal_csam', 'illegal_other', 'harassment', 'copyright', 'spam', 'other'];
const INIT_OPTIONS = ['active', 'frozen'] as const;
const POST_OPTIONS = ['present', 'withheld', 'removed'] as const;
const AUTHOR_OPTIONS = ['notmuted', 'muted', 'cantmute'] as const;
type InitFlag = (typeof INIT_OPTIONS)[number];
type PostFlag = (typeof POST_OPTIONS)[number];
type AuthorFlag = (typeof AUTHOR_OPTIONS)[number];

function toggle<T>(set: Set<T>, v: T): Set<T> {
  const next = new Set(set);
  if (next.has(v)) next.delete(v);
  else next.add(v);
  return next;
}

const initFlag = (r: AdminReportGroup): InitFlag => (r.frozen ? 'frozen' : 'active');
const postFlag = (r: AdminReportGroup): PostFlag =>
  r.postRemoved ? 'removed' : r.postWithheld ? 'withheld' : 'present';
const authorFlag = (r: AdminReportGroup): AuthorFlag => (!r.authorMutable ? 'cantmute' : r.authorMuted ? 'muted' : 'notmuted');

function FilterGroup<T extends string>({
  label,
  options,
  selected,
  labelFor,
  onToggle,
}: {
  label: string;
  options: readonly T[];
  selected: Set<T>;
  labelFor: (v: T) => string;
  onToggle: (v: T) => void;
}) {
  return (
    <fieldset className="border border-border rounded-md px-2 py-1.5">
      <legend className="font-body text-muted text-[10px] uppercase tracking-[0.4px] px-1">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = selected.has(o);
          return (
            <button
              key={o}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(o)}
              className={`text-[11px] px-2 py-0.5 rounded-sm border transition-colors ${
                on ? 'bg-gold/15 border-gold text-text' : 'border-border text-muted hover:bg-surface'
              }`}
            >
              {labelFor(o)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function formatTime(iso: string): string {
  return formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatDay(when: string | Date): string {
  return formatDate(when, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

const ENFORCE_ERROR_COPY: Record<string, string> = {
  post_already_destroyed: 'reports.admin.errorPostAlreadyDestroyed',
  post_not_withheld: 'reports.admin.errorPostNotWithheld',
  report_frozen: 'reports.admin.errorFrozenEnforce',
};

const REMOVE_ERROR_COPY: Record<string, string> = {
  organizer_cannot_be_removed: 'reports.admin.errorRemoveOrganizer',
  author_gone: 'reports.admin.errorRemoveGone',
  initiative_frozen: 'reports.admin.errorRemoveFrozen',
  initiative_closing: 'reports.admin.errorRemoveClosing',
};

// For a sealed message, the reported text is the reporter's own copy, sent by their app. The console says
// whether the server found it matched the franking tag the writer's app stored, or that it could not
// check.
export function reporterCopyNote(t: TFunction, verified: boolean | undefined): string {
  if (verified === true) return t('reports.admin.reporterCopyMatched');
  if (verified === false) return t('reports.admin.reporterCopyNotMatched');
  return t('reports.admin.reporterCopyNote');
}

function reasonSummary(reasons: ReportReason[], t: TFunction): string {
  const counts = new Map<ReportReason, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts.entries()].map(([r, n]) => `${t(`reports.admin.reason.${r}`)} ×${n}`).join(', ');
}

function statusColor(status: AdminReportGroup['status']): string {
  switch (status) {
    case 'open':
      return 'text-red border-red';
    case 'recheck':
      return 'text-teal border-teal';
    case 'escalated':
      return 'text-gold border-gold';
    default:
      return 'text-muted border-border';
  }
}

function StatusPill({ status }: { status: AdminReportGroup['status'] }) {
  const { t } = useTranslation();
  return (
    <span className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-sm border ${statusColor(status)}`}>
      {t(`reports.admin.status.${status}`)}
    </span>
  );
}

function StatusBadge({ status }: { status: AdminReportGroup['status'] }) {
  const { t } = useTranslation();
  const cls = statusColor(status);
  return (
    <span
      title={t(`reports.admin.status.${status}`)}
      className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide ${cls}`}
    >
      <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border ${cls}`}>
        {status === 'resolved' && <Mark name="check" className="h-3.5 w-auto shrink-0" />}
      </span>
      {t(`reports.admin.statusAbbr.${status}`)}
    </span>
  );
}

function MiniState({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-muted">{label}:</span>
      <span className={warn ? 'text-red font-semibold' : 'text-text'}>{value}</span>
    </span>
  );
}

function StatusRow({ label, value, tone }: { label: string; value: string; tone: 'ok' | 'warn' | 'muted' }) {
  const cls = tone === 'warn' ? 'text-red font-semibold' : tone === 'muted' ? 'text-muted' : 'text-text';
  return (
    <div className="flex items-center justify-between gap-3 text-[13px]">
      <span className="text-muted">{label}</span>
      <span className={cls}>{value}</span>
    </div>
  );
}

function RestoreWindowNote({ recordedAt }: { recordedAt: string }) {
  const { t } = useTranslation();
  const { earliest, latest } = restoreWindow(recordedAt);
  return (
    <div className="text-[12px] leading-snug">
      <p className="text-text">
        {t('reports.admin.counterNoticeWindow', { earliest: formatDay(earliest), latest: formatDay(latest) })}
      </p>
      <p className="text-muted mt-0.5">{t('reports.admin.counterNoticeWindowNote')}</p>
    </div>
  );
}

// One case and its actions. Each action sends the case reference and the operator's choices only, and the
// server finds the post, its author and the group from that reference.
function ReportDetail({ report, onOpenNext }: { report: AdminReportGroup; onOpenNext?: () => void }) {
  const { t } = useTranslation();
  const { hasNew, markSeen } = useFollowupSeen();
  const followupIsNew = hasNew(report.ref, report.followup?.lastReplyAt ?? null);
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [removePost, setRemovePost] = useState(false);
  const [withhold, setWithhold] = useState(false);
  // The complainant's notice, if the operator enters one, is quoted in the message the app sends the
  // author about the withhold.
  const [withholdNote, setWithholdNote] = useState('');
  const [copyrightConfirmed, setCopyrightConfirmed] = useState(false);
  const [muteAuthor, setMuteAuthor] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const stateQuery = useQuery({
    queryKey: ['admin', 'report-status', report.ref],
    queryFn: () => getReportStatus(adminFetch, report.ref),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const st: ReportEnforcementState | undefined = stateQuery.data;

  const copyrightClaimed = report.reasons.includes('copyright');

  const onError = (err: unknown) => {
    setStatus('');
    const spelled = err instanceof ApiError ? ENFORCE_ERROR_COPY[err.code] : undefined;
    if (spelled) {
      refresh();
      setError(t(spelled));
      return;
    }
    setError(err instanceof ApiError ? t('admin.dashboard.error', { code: err.code }) : String(err));
  };
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'queue-counts'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'report-status', report.ref] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'report', report.ref] });
  };
  const afterEnforce = (message: string) => {
    refresh();
    setError('');
    setStatus(message);
  };

  const onResolveError = (err: unknown) => {
    if (err instanceof ApiError && err.code === 'copyright_requires_withhold') {
      refresh();
      setStatus('');
      setRemovePost(false);
      setError(t('reports.admin.errorCopyrightRemove'));
      return;
    }
    if (err instanceof ApiError && err.code === 'copyright_confirmation_required') {
      setStatus('');
      setError(t('reports.admin.errorCopyrightConfirmation'));
      return;
    }
    if (err instanceof ApiError && (err.code === 'report_already_resolved' || err.code === 'report_frozen')) {
      refresh();
      setStatus('');
      setError(t(err.code === 'report_frozen' ? 'reports.admin.errorFrozenResolve' : 'reports.admin.errorAlreadyResolved'));
      return;
    }
    onError(err);
  };

  // Resolving can delete the post for good, or withhold it (hidden but kept, so it can be restored), and
  // can stop the author posting. A withhold needs the operator's statement that it answers a copyright
  // notice, and a copyright report offers no delete.
  const resolve = useMutation({
    mutationFn: (actions: {
      removePost?: boolean;
      withholdPost?: boolean;
      withholdNote?: string;
      copyrightConfirmed?: boolean;
      muteAuthor?: boolean;
    }) =>
      resolveReport(adminFetch, report.ref, actions),
    onSuccess: (data) => {
      refresh();
      setError('');
      setStatus(
        data.authorNotified === undefined
          ? ''
          : data.authorNotified
            ? t('reports.admin.statusAuthorNotified')
            : t('reports.admin.statusAuthorNotNotified'),
      );
    },
    onError: onResolveError,
  });
  // The other actions: let the author post again, remove the author (their account is deleted as if they
  // had left), restore a withheld post, record that a counter-notice was filed (one way only), and freeze
  // or unfreeze all posting in the group.
  const unmute = useMutation({
    mutationFn: () => unmuteReportedAuthor(adminFetch, report.ref),
    onSuccess: () => afterEnforce(t('reports.admin.statusUnmuted')),
    onError,
  });
  const removeAuthor = useMutation({
    mutationFn: () => removeReportedAuthor(adminFetch, report.ref),
    onSuccess: () => {
      setConfirmingRemoval(false);
      afterEnforce(t('reports.admin.statusAuthorRemoved'));
    },
    onError: (err) => {
      setConfirmingRemoval(false);
      const spelled = err instanceof ApiError ? REMOVE_ERROR_COPY[err.code] : undefined;
      if (spelled) {
        refresh();
        setStatus('');
        setError(t(spelled));
        return;
      }
      onError(err);
    },
  });
  const restore = useMutation({
    mutationFn: () => restoreWithheldReportPost(adminFetch, report.ref),
    onSuccess: () => afterEnforce(t('reports.admin.statusRestored')),
    onError,
  });
  const counterNotice = useMutation({
    mutationFn: () => recordReportCounterNotice(adminFetch, report.ref),
    onSuccess: () => afterEnforce(t('reports.admin.statusCounterNoticeRecorded')),
    onError,
  });
  const freeze = useMutation({
    mutationFn: (frozen: boolean) => setReportInitiativeFrozen(adminFetch, report.ref, frozen),
    onSuccess: (data, frozen) => {
      if (!frozen) return afterEnforce(t('reports.admin.statusUnfrozen'));
      return afterEnforce(
        data.reportEscalationSkipped === 'preserved'
          ? t('reports.admin.statusFrozenHeldNoEscalate')
          : t('reports.admin.statusFrozen'),
      );
    },
    onError,
  });
  const enforcing = unmute.isPending || freeze.isPending;

  const resolved = report.status === 'resolved';
  const canMuteHere = st?.authorMutable && !st.authorMuted;
  const reportsGone = report.reportCount === 0;

  return (
    <Card>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <span className="text-[11px] font-bold uppercase tracking-wide">
          {reportsGone ? t('reports.admin.noReportsLeft') : t('reports.admin.reportedBy', { count: report.reportCount })}
        </span>
        <StatusPill status={report.status} />
        <CopyLinkButton link={reportTicketLink(report.ref)} label={t('reports.admin.copyTicketLink')} className="ml-auto" />
      </div>
      <div className="text-[11px] text-muted mb-1">
        {t('reports.admin.ticketRef')} <span className="font-mono text-text select-all break-all">{report.ref}</span>
      </div>
      <div className="text-[11px] text-muted mb-3">
        {t('reports.admin.lastReported', { time: formatTime(report.lastReportedAt) })}
        {report.resolution ? ` · ${report.resolution}` : ''}
      </div>

      {reportsGone ? (
        <p className="text-muted text-sm mb-3">{t('reports.admin.noReportsLeftBody')}</p>
      ) : (
        <>
          <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">{t('reports.admin.reportedContent')}</div>
          <div className="bg-bg border border-border rounded-md px-3 py-2 text-sm whitespace-pre-wrap break-words mb-3">
            {report.snapshotBody || t('reports.admin.emptyContent')}
          </div>
          {report.snapshotFromReporter && <p className="text-[11px] text-muted -mt-2 mb-3">{reporterCopyNote(t, report.snapshotVerified)}</p>}

          <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">{t('reports.admin.reasonsHeading')}</div>
          <div className="text-sm mb-3">{reasonSummary(report.reasons, t)}</div>
        </>
      )}

      {!reportsGone && (report.followup?.replies ?? 0) > 0 && (
        <div
          className={`font-mono text-[11px] uppercase tracking-wide mb-1 ${
            followupIsNew ? 'text-danger-fg' : 'text-gold'
          }`}
        >
          {followupIsNew
            ? t('reports.admin.followupNewBadge', { count: report.followup!.replies })
            : t('reports.admin.followupRepliesBadge', { count: report.followup!.replies })}
        </div>
      )}
      {!reportsGone && (
        <ReportFollowup
          ref={report.ref}
          replies={report.followup?.replies ?? 0}
          onSeen={() => markSeen(report.ref, report.followup?.lastReplyAt ?? null)}
        />
      )}

      {(st?.postWithheld || (report.takedown?.replies ?? 0) > 0) && <TakedownExchange ref={report.ref} />}

      {report.notes.length > 0 && (
        <>
          <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">
            {t('reports.admin.notesHeading', { count: report.notes.length })}
          </div>
          <ul className="flex flex-col gap-1.5 mb-3">
            {report.notes.map((n, i) => (
              <li key={i} className="text-sm whitespace-pre-wrap break-words border-l-2 border-border pl-2">
                {n}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">{t('reports.admin.caseStatus')}</div>
      <div className={`border rounded-md px-3 py-2 mb-3 flex flex-col gap-1 ${st?.frozen ? 'border-red/50 bg-danger-bg' : 'border-border bg-bg'}`}>
        {st ? (
          <>
            <StatusRow
              label={t('reports.admin.stInitiative')}
              value={st.frozen ? t('reports.admin.stInitiativeFrozen') : t('reports.admin.stInitiativeActive')}
              tone={st.frozen ? 'warn' : 'ok'}
            />
            <StatusRow
              label={t('reports.admin.stPost')}
              value={
                st.postRemoved
                  ? t('reports.admin.stPostRemoved')
                  : st.postWithheld
                    ? t('reports.admin.stPostWithheld')
                    : t('reports.admin.stPostPresent')
              }
              tone={st.postRemoved ? 'muted' : st.postWithheld ? 'warn' : 'ok'}
            />
            {st.postWithheld && (
              <StatusRow
                label={t('reports.admin.stCounterNotice')}
                value={
                  st.counterNoticeFiled
                    ? st.counterNoticeAt
                      ? t('reports.admin.stCounterNoticeFiledOn', { date: formatDay(st.counterNoticeAt) })
                      : t('reports.admin.stCounterNoticeFiled')
                    : t('reports.admin.stCounterNoticeNone')
                }
                tone={st.counterNoticeFiled ? 'warn' : 'muted'}
              />
            )}
            {st.postWithheld && st.counterNoticeFiled && st.counterNoticeAt && (
              <RestoreWindowNote recordedAt={st.counterNoticeAt} />
            )}
            <StatusRow
              label={t('reports.admin.stAuthor')}
              value={
                !st.authorMutable
                  ? t('reports.admin.stAuthorUnmutable')
                  : st.authorMuted
                    ? t('reports.admin.stAuthorMuted')
                    : t('reports.admin.stAuthorNotMuted')
              }
              tone={st.authorMuted ? 'warn' : 'muted'}
            />
            {st.authorIsLead && (
              <>
                <StatusRow label={t('reports.admin.stAuthority')} value={t('reports.admin.stAuthorityLead')} tone="warn" />
                <p className="text-muted text-[11px] leading-snug">{t('reports.admin.stAuthorityLeadNote')}</p>
              </>
            )}
            {report.authorWasLead != null && (
              <StatusRow
                label={t('reports.admin.stAuthorityAtPost')}
                value={
                  report.authorWasLead
                    ? t('reports.admin.stAuthorityAtPostLead')
                    : t('reports.admin.stAuthorityAtPostMember')
                }
                tone={report.authorWasLead ? 'warn' : 'muted'}
              />
            )}
          </>
        ) : (
          <span className="text-muted text-[13px]">
            {stateQuery.isError ? t('reports.admin.statusUnavailable') : t('reports.admin.statusLoading')}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {error}
        </div>
      )}

      {resolved ? (
        <p className="text-muted text-sm">{t('reports.admin.alreadyResolved')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {copyrightClaimed ? (
            <p className="text-muted text-[13px]">{t('reports.admin.removeUnavailableCopyright')}</p>
          ) : (
            <label className={`flex items-center gap-2 text-sm ${st?.postRemoved ? 'text-muted' : ''}`}>
              <input
                type="checkbox"
                checked={removePost && !st?.postRemoved}
                disabled={st?.postRemoved}
                onChange={(e) => {
                  setRemovePost(e.target.checked);
                  if (e.target.checked) setWithhold(false);
                }}
              />
              {st?.postRemoved ? t('reports.admin.postAlreadyRemoved') : t('reports.admin.removePost')}
            </label>
          )}
          {!st?.postRemoved && (
            <label className={`flex items-center gap-2 text-sm ${st?.postWithheld ? 'text-muted' : ''}`}>
              <input
                type="checkbox"
                checked={withhold && !st?.postWithheld}
                disabled={st?.postWithheld}
                onChange={(e) => {
                  setWithhold(e.target.checked);
                  if (e.target.checked) setRemovePost(false);
                  if (!e.target.checked) setCopyrightConfirmed(false);
                }}
              />
              {st?.postWithheld ? t('reports.admin.postAlreadyWithheld') : t('reports.admin.withholdPost')}
            </label>
          )}
          {!st?.postRemoved && !st?.postWithheld && (
            <p className="text-muted text-[12px] leading-snug">{t('reports.admin.withholdExplainer')}</p>
          )}
          {withhold && !st?.postWithheld && (
            <div className="flex flex-col gap-1">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={copyrightConfirmed}
                  onChange={(e) => setCopyrightConfirmed(e.target.checked)}
                />
                {t('reports.admin.withholdCopyrightConfirm')}
              </label>
              <p className="text-muted text-[12px] leading-snug">{t('reports.admin.withholdCopyrightNote')}</p>
            </div>
          )}
          {withhold && !st?.postWithheld && (
            <div className="flex flex-col gap-1">
              <label htmlFor="withhold-note" className="text-sm">
                {t('reports.admin.withholdNoteLabel')}
              </label>
              <p className="text-muted text-[12px] leading-snug">
                {t('reports.admin.withholdNoteCopyright')}
              </p>
              <textarea
                id="withhold-note"
                value={withholdNote}
                onChange={(e) => setWithholdNote(e.target.value)}
                rows={5}
                maxLength={4000}
                className="font-body bg-bg border border-border text-text w-full px-3 py-2 rounded-md text-[13px] outline-none focus:border-gold resize-vertical"
              />
            </div>
          )}
          {canMuteHere ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={muteAuthor} onChange={(e) => setMuteAuthor(e.target.checked)} />
              {st?.authorIsLead ? t('reports.admin.muteAuthorLead') : t('reports.admin.muteAuthor')}
            </label>
          ) : st?.authorMuted ? (
            <p className="text-muted text-[13px]">{t('reports.admin.muteAlready')}</p>
          ) : st && !st.authorMutable ? (
            <p className="text-muted text-[13px]">{t('reports.admin.muteUnavailable')}</p>
          ) : null}
          {withhold && copyrightConfirmed && !st?.postWithheld && !withholdNote.trim() && (
            <p className="text-[12px] leading-snug text-gold">{t('reports.admin.withholdNoteMissing')}</p>
          )}
          {withhold && !copyrightConfirmed && !st?.postWithheld && (
            <p className="text-[12px] leading-snug text-gold">{t('reports.admin.withholdCopyrightNeeded')}</p>
          )}
          <div className="mt-1">
            <Button
              onClick={() =>
                resolve.mutate({
                  removePost: removePost && !copyrightClaimed,
                  withholdPost: withhold && !st?.postWithheld,
                  withholdNote: withhold ? withholdNote.trim() || undefined : undefined,
                  copyrightConfirmed: withhold && !st?.postWithheld ? copyrightConfirmed : undefined,
                  muteAuthor: muteAuthor && Boolean(canMuteHere),
                })
              }
              disabled={resolve.isPending || (withhold && !st?.postWithheld && !copyrightConfirmed)}
            >
              {resolve.isPending
                ? t('reports.admin.resolving')
                : (removePost && !copyrightClaimed && !st?.postRemoved) ||
                    (withhold && !st?.postWithheld) ||
                    (muteAuthor && canMuteHere)
                  ? t('reports.admin.resolveCta')
                  : t('reports.admin.dismissCta')}
            </Button>
          </div>
        </div>
      )}

      <div className="mt-4 pt-3 border-t border-border">
        <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">
          {t('reports.admin.enforcementHeading')}
        </div>
        <p className="text-muted text-[13px] mb-2">{t('reports.admin.enforcementNote')}</p>
        <div className="flex flex-wrap gap-2">
          {st?.authorMuted && (
            <Button variant="ghost" onClick={() => unmute.mutate()} disabled={enforcing}>
              {t('reports.admin.unmuteAuthor')}
            </Button>
          )}
          {st?.postWithheld && (
            <Button variant="primary" onClick={() => restore.mutate()} disabled={enforcing}>
              {t('reports.admin.restorePost')}
            </Button>
          )}
          {st?.postWithheld && !st.counterNoticeFiled && (
            <Button variant="ghost" onClick={() => counterNotice.mutate()} disabled={enforcing}>
              {t('reports.admin.recordCounterNotice')}
            </Button>
          )}
          {st?.frozen ? (
            <Button variant="primary" onClick={() => freeze.mutate(false)} disabled={enforcing}>
              <Mark name="lockOpen" className="h-5 w-auto shrink-0" />{' '}
              {t('reports.admin.unfreezeInitiative')}
            </Button>
          ) : st ? (
            <Button variant="danger" onClick={() => freeze.mutate(true)} disabled={enforcing}>
              <Mark name="lock" className="h-5 w-auto shrink-0" />{' '}
              {t('reports.admin.freezeInitiative')}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => unmute.mutate()} disabled={enforcing}>
                {t('reports.admin.unmuteAuthor')}
              </Button>
              <Button variant="danger" onClick={() => freeze.mutate(true)} disabled={enforcing}>
                <Mark name="lock" className="h-5 w-auto shrink-0" />{' '}
              {t('reports.admin.freezeInitiative')}
              </Button>
              <Button variant="primary" onClick={() => freeze.mutate(false)} disabled={enforcing}>
                <Mark name="lockOpen" className="h-5 w-auto shrink-0" />{' '}
              {t('reports.admin.unfreezeInitiative')}
              </Button>
            </>
          )}
        </div>
        {status && (
          <div role="status" className="mt-2 bg-success-bg border border-success-fg/30 text-success-fg rounded-md px-3 py-2 text-[13px]">
            {status}
          </div>
        )}
        {onOpenNext && (
          <div className="mt-2">
            <Button variant="ghost" onClick={onOpenNext}>
              {t('reports.admin.openNextCase')}
            </Button>
          </div>
        )}
      </div>

      {st?.authorMutable && (
        <div className="mt-4 pt-3 border-t border-border">
          <div className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1">{t('reports.admin.removeHeading')}</div>
          <p className="text-muted text-[13px] mb-2">{t('reports.admin.removeAuthorNote')}</p>
          {st.postWithheld && (
            <p className="text-[12px] leading-snug text-gold mb-2">{t('reports.admin.removeAuthorWithheldWarning')}</p>
          )}
          <p className="text-[12px] leading-snug text-gold mb-2">{t('reports.admin.removeAuthorKeyNote')}</p>
          {confirmingRemoval ? (
            <div role="group" aria-label={t('reports.admin.removeAuthor')} className="flex flex-col gap-2">
              <p className="text-sm">{t('reports.admin.removeAuthorConfirm')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => removeAuthor.mutate()} disabled={removeAuthor.isPending}>
                  {removeAuthor.isPending ? t('reports.admin.removeAuthorBusy') : t('reports.admin.removeAuthorConfirmCta')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmingRemoval(false)} disabled={removeAuthor.isPending}>
                  {t('reports.admin.removeAuthorCancelCta')}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="danger" onClick={() => setConfirmingRemoval(true)} disabled={enforcing}>
              {t('reports.admin.removeAuthor')}
            </Button>
          )}
        </div>
      )}

      {!reportsGone && (
        <AdminNote
          initialNote={report.adminNote ?? ''}
          onSave={(note) => saveReportNote(adminFetch, report.ref, note).then(refresh)}
        />
      )}
    </Card>
  );
}

function clusterTag(ref: string): string {
  return ref.replace(/-/g, '').slice(0, 4);
}

type FocusedCluster =
  | { kind: 'author'; authorRef: string; tag: string }
  | { kind: 'initiative'; initiativeRef: string; tag: string }
  | { kind: 'organizer'; initiativeRef: string; tag: string };
type GroupBy = 'none' | 'author' | 'initiative';

function focusDrillOpts(f: FocusedCluster): { authorRef?: string; initiativeRef?: string; authorNull?: boolean } {
  if (f.kind === 'author') return { authorRef: f.authorRef };
  if (f.kind === 'organizer') return { initiativeRef: f.initiativeRef, authorNull: true };
  return { initiativeRef: f.initiativeRef };
}
function focusKeyOf(f: FocusedCluster): string {
  return f.kind === 'author' ? `a:${f.authorRef}` : `${f.kind === 'organizer' ? 'o' : 'i'}:${f.initiativeRef}`;
}

// Cluster chips gather the cases of one author or one group through opaque references, with counts. They
// name nobody.
function ClusterChips({ r, onOpen }: { r: AdminReportGroup; onOpen: (c: FocusedCluster) => void }) {
  const { t } = useTranslation();
  const base = 'inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-sm border';
  const initiativeRef = r.initiativeRef;
  if (!initiativeRef) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {r.authorRef ? (
        <button
          type="button"
          onClick={() => onOpen({ kind: 'author', authorRef: r.authorRef!, tag: clusterTag(r.authorRef!) })}
          title={t('reports.admin.clusterAuthorTitle')}
          className={`${base} ${r.authorMuted ? 'border-red text-red' : 'border-border text-muted hover:bg-surface'}`}
        >
          <span className="font-mono">▢{clusterTag(r.authorRef)}</span>
          <span>{t('reports.admin.clusterPosts', { count: r.authorPostCount })}</span>
          {r.authorMuted && <span className="font-semibold">· {t('reports.admin.stAuthorMuted')}</span>}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onOpen({ kind: 'organizer', initiativeRef, tag: clusterTag(initiativeRef) })}
          title={t('reports.admin.clusterOrganizerTitle')}
          className={`${base} border-border text-muted hover:bg-surface`}
        >
          <span className="font-mono">{t('reports.admin.clusterOrganizer', { tag: clusterTag(initiativeRef) })}</span>
          <span>{t('reports.admin.clusterPosts', { count: r.organizerPostCount })}</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => onOpen({ kind: 'initiative', initiativeRef, tag: clusterTag(initiativeRef) })}
        title={t('reports.admin.clusterInitiativeTitle')}
        className={`${base} ${r.frozen ? 'border-red text-red' : 'border-border text-muted hover:bg-surface'}`}
      >
        <span className="font-mono">▣{clusterTag(initiativeRef)}</span>
        <span>{t('reports.admin.clusterPosts', { count: r.initiativePostCount })}</span>
        {r.frozen && <span className="font-semibold">· {t('reports.admin.stInitiativeFrozenShort')}</span>}
      </button>
    </div>
  );
}

function ReportRow({
  r,
  selected,
  onSelect,
  onOpenCluster,
}: {
  r: AdminReportGroup;
  selected: boolean;
  onSelect: () => void;
  onOpenCluster: (c: FocusedCluster) => void;
}) {
  const { t } = useTranslation();
  const { hasNew } = useFollowupSeen();
  const followupIsNew = hasNew(r.ref, r.followup?.lastReplyAt ?? null);
  return (
    <div className={`border-2 rounded-md transition-colors ${selected ? 'border-gold bg-gold/10' : 'border-border bg-bg'}`}>
      <button type="button" onClick={onSelect} className="w-full text-left px-3 pt-2 pb-1 rounded-t-[1px] hover:bg-surface">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wide">
            {r.reportCount === 0 ? t('reports.admin.noReportsLeft') : t('reports.admin.reportedBy', { count: r.reportCount })}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {followupIsNew && (
              <span className="text-[10px] font-bold uppercase tracking-wide text-danger-fg border border-red/50 rounded-sm px-1.5 py-0.5">
                {t('reports.admin.followupNewChip')}
              </span>
            )}
            {r.takedown?.awaitingTeam && (
              <span className="text-[10px] font-bold uppercase tracking-wide bg-red text-bg rounded-sm px-1.5 py-0.5">
                {t('reports.admin.awaitingAuthorChip')}
              </span>
            )}
            <StatusBadge status={r.status} />
          </div>
        </div>
        {r.reportCount === 0 ? (
          <div className="text-[13px] text-muted mt-1 line-clamp-2 break-words">{t('reports.admin.noReportsLeftBody')}</div>
        ) : (
          <>
            <div className="text-[13px] text-text mt-1 line-clamp-2 break-words">
              {r.snapshotBody || t('reports.admin.emptyContent')}
            </div>
            {r.snapshotFromReporter && <div className="text-[11px] text-muted mt-1">{reporterCopyNote(t, r.snapshotVerified)}</div>}
            <div className="text-[11px] text-muted mt-1 line-clamp-1">{reasonSummary(r.reasons, t)}</div>
          </>
        )}
        {r.authorIsLead && (
          <div className="mt-1">
            <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-teal border border-teal rounded-sm px-1.5 py-0.5">
              {t('reports.admin.authorIsLead')}
            </span>
          </div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] mt-1">
          <MiniState
            label={t('reports.admin.stInitiative')}
            value={r.frozen ? t('reports.admin.stInitiativeFrozenShort') : t('reports.admin.stInitiativeActive')}
            warn={r.frozen}
          />
          <MiniState
            label={t('reports.admin.stPost')}
            value={
              r.postRemoved
                ? t('reports.admin.stPostRemoved')
                : r.postWithheld
                  ? t('reports.admin.stPostWithheld')
                  : t('reports.admin.stPostPresent')
            }
            warn={r.postRemoved || Boolean(r.postWithheld)}
          />
          <MiniState
            label={t('reports.admin.stAuthor')}
            value={
              !r.authorMutable
                ? t('reports.admin.stAuthorUnmutableShort')
                : r.authorMuted
                  ? t('reports.admin.stAuthorMuted')
                  : t('reports.admin.stAuthorNotMuted')
            }
            warn={r.authorMuted}
          />
        </div>
        <div className="text-[11px] text-muted mt-0.5">{formatTime(r.lastReportedAt)}</div>
      </button>
      <div className="px-3 pb-2 pt-0.5">
        <ClusterChips r={r} onOpen={onOpenCluster} />
      </div>
    </div>
  );
}

function GroupToggle({ value, onChange }: { value: GroupBy; onChange: (v: GroupBy) => void }) {
  const { t } = useTranslation();
  const opts: [GroupBy, string][] = [
    ['none', 'groupNone'],
    ['author', 'groupAuthor'],
    ['initiative', 'groupInitiative'],
  ];
  return (
    <div className="flex items-center gap-2">
      <span className="font-body text-muted text-[10px] uppercase tracking-[0.4px]">{t('reports.admin.groupBy')}</span>
      <div className="inline-flex rounded-sm border border-border overflow-hidden">
        {opts.map(([v, k]) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={`text-[11px] px-2 py-0.5 ${value === v ? 'bg-gold/15 text-text' : 'text-muted hover:bg-surface'}`}
          >
            {t(`reports.admin.${k}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

function CountPill({ label, n, cls }: { label: string; n: number; cls: string }) {
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border ${cls}`}>
      <span className="font-bold">{n}</span>
      {label}
    </span>
  );
}

function clusterFocus(c: AdminReportCluster): FocusedCluster {
  if (c.kind === 'author') return { kind: 'author', authorRef: c.authorRef!, tag: clusterTag(c.authorRef!) };
  if (c.kind === 'organizer') return { kind: 'organizer', initiativeRef: c.initiativeRef, tag: clusterTag(c.initiativeRef) };
  return { kind: 'initiative', initiativeRef: c.initiativeRef, tag: clusterTag(c.initiativeRef) };
}

function ClusterList({ by, onOpen }: { by: 'author' | 'initiative'; onOpen: (c: FocusedCluster) => void }) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const query = useQuery({
    queryKey: ['admin', 'report-clusters', by],
    queryFn: () => listReportClusters(adminFetch, by),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  if (query.isLoading) return <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>;
  if (query.isError)
    return (
      <p role="alert" className="text-danger-fg text-sm">
        {t('reports.admin.loadError')}
      </p>
    );
  const clusters = query.data?.clusters ?? [];
  if (clusters.length === 0) return <p className="text-muted text-sm">{t('reports.admin.empty')}</p>;
  return (
    <div className="flex flex-col gap-2 max-h-[70vh] overflow-y-auto pr-1">
      {clusters.map((c) => {
        const label =
          c.kind === 'author'
            ? t('reports.admin.clusterAuthor', { tag: clusterTag(c.authorRef!) })
            : c.kind === 'organizer'
              ? t('reports.admin.clusterOrganizer', { tag: clusterTag(c.initiativeRef) })
              : t('reports.admin.clusterInitiative', { tag: clusterTag(c.initiativeRef) });
        return (
          <button
            key={`${c.kind}:${c.authorRef ?? ''}:${c.initiativeRef}`}
            type="button"
            onClick={() => onOpen(clusterFocus(c))}
            className="w-full text-left border-2 border-border rounded-md px-3 py-2 bg-bg hover:bg-surface transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[12px] font-semibold">{label}</span>
              <span className="text-[11px] text-muted">{t('reports.admin.clusterPosts', { count: c.total })}</span>
            </div>
            <div className="flex flex-wrap gap-x-2 gap-y-1 text-[10px] mt-1.5">
              {c.open > 0 && <CountPill label={t('reports.admin.status.open')} n={c.open} cls="text-red border-red" />}
              {c.recheck > 0 && <CountPill label={t('reports.admin.status.recheck')} n={c.recheck} cls="text-teal border-teal" />}
              {c.escalated > 0 && (
                <CountPill label={t('reports.admin.status.escalated')} n={c.escalated} cls="text-gold border-gold" />
              )}
              {c.resolved > 0 && (
                <CountPill label={t('reports.admin.status.resolved')} n={c.resolved} cls="text-muted border-border" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

// Opens one case by a reference pasted from a message or a console link.
function RefLookup({ onOpen, notFound }: { onOpen: (ref: string) => void; notFound: boolean }) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState('');
  const [unparsed, setUnparsed] = useState(false);

  const submit = () => {
    const ref = extractReportRef(raw);
    setUnparsed(ref === null);
    if (ref) onOpen(ref);
  };

  return (
    <div className="bg-surface border border-border rounded-md px-4 py-3">
      <label htmlFor="report-ref-lookup" className="text-[13px] font-semibold">
        {t('reports.admin.lookupLabel')}
      </label>
      <p className="text-muted text-[12px] leading-snug mt-0.5 mb-2">{t('reports.admin.lookupHint')}</p>
      <div className="flex items-start gap-2">
        <input
          id="report-ref-lookup"
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setUnparsed(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t('reports.admin.lookupPlaceholder')}
          className="font-mono bg-bg border border-border text-text flex-1 min-w-0 px-3 py-2 rounded-md text-[13px] outline-none focus:border-gold"
        />
        <Button onClick={submit} disabled={!raw.trim()}>
          {t('reports.admin.lookupOpen')}
        </Button>
      </div>
      {unparsed && (
        <p role="status" className="text-[12px] leading-snug text-danger-fg mt-2">
          {t('reports.admin.lookupNoRef')}
        </p>
      )}
      {!unparsed && notFound && (
        <p role="status" className="text-[12px] leading-snug text-danger-fg mt-2">
          {t('reports.admin.lookupNotFound')}
        </p>
      )}
    </div>
  );
}

function oldestWaitingCase(reports: AdminReportGroup[]): AdminReportGroup | null {
  let oldest: AdminReportGroup | null = null;
  let oldestSince = '';
  for (const r of reports) {
    const since = r.status === 'open' ? r.firstReportedAt : r.status === 'recheck' ? r.lastReportedAt : null;
    if (since && (!oldest || since < oldestSince)) {
      oldest = r;
      oldestSince = since;
    }
  }
  return oldest;
}

export function ReportsInbox({
  deepLink,
}: {
  deepLink?: {
    ref?: string;
    cluster?: 'author' | 'initiative' | 'organizer';
    authorRef?: string;
    initiativeRef?: string;
    view?: 'frozen';
    openOldestWaiting?: boolean;
  };
}) {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const [selected, setSelected] = useState<string | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  const listColumnRef = useRef<HTMLDivElement>(null);
  const detailColumnRef = useRef<HTMLDivElement>(null);
  const openCase = (ref: string) => {
    setSelected(ref);
    setRevealTick((n) => n + 1);
  };
  const [statusSel, setStatusSel] = useState<Set<ReportGroupStatus>>(new Set(['open', 'recheck']));
  const [awaitingAuthor, setAwaitingAuthor] = useState(false);
  const [reasonSel, setReasonSel] = useState<Set<ReportReason>>(new Set());
  const [initSel, setInitSel] = useState<Set<InitFlag>>(new Set());
  const [postSel, setPostSel] = useState<Set<PostFlag>>(new Set());
  const [authorSel, setAuthorSel] = useState<Set<AuthorFlag>>(new Set());
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [focused, setFocused] = useState<FocusedCluster | null>(null);
  const [statusBeforeFocus, setStatusBeforeFocus] = useState<Set<ReportGroupStatus> | null>(null);
  const openCluster = (c: FocusedCluster) => {
    if (!focused) {
      setStatusBeforeFocus(statusSel);
      setStatusSel(new Set(STATUS_OPTIONS));
    }
    setFocused(c);
  };
  const closeCluster = () => {
    if (statusBeforeFocus) setStatusSel(statusBeforeFocus);
    setStatusBeforeFocus(null);
    setFocused(null);
  };
  const showFrozen = () => {
    if (focused) closeCluster();
    setGroupBy('none');
    setAwaitingAuthor(false);
    setReasonSel(new Set());
    setPostSel(new Set());
    setAuthorSel(new Set());
    setStatusSel(new Set(STATUS_OPTIONS));
    setInitSel(new Set<InitFlag>(['frozen']));
  };

  const dlRef = deepLink?.ref;
  const dlCluster = deepLink?.cluster;
  const dlAuthorRef = deepLink?.authorRef;
  const dlInitiativeRef = deepLink?.initiativeRef;
  const dlView = deepLink?.view;
  const dlOldest = deepLink?.openOldestWaiting ?? false;
  useEffect(() => {
    if (dlCluster === 'author' && dlAuthorRef) {
      openCluster({ kind: 'author', authorRef: dlAuthorRef, tag: clusterTag(dlAuthorRef) });
    } else if (dlCluster === 'initiative' && dlInitiativeRef) {
      openCluster({ kind: 'initiative', initiativeRef: dlInitiativeRef, tag: clusterTag(dlInitiativeRef) });
    } else if (dlCluster === 'organizer' && dlInitiativeRef) {
      openCluster({ kind: 'organizer', initiativeRef: dlInitiativeRef, tag: clusterTag(dlInitiativeRef) });
    }
    if (dlRef) openCase(dlRef);
  }, [dlRef, dlCluster, dlAuthorRef, dlInitiativeRef]);
  useEffect(() => {
    if (dlView === 'frozen') showFrozen();
  }, [dlView]);

  const statusKey = [...statusSel].sort().join(',');
  const reasonKey = [...reasonSel].sort().join(',');
  const focusKey = focused ? focusKeyOf(focused) : '';
  const flatEnabled = focused !== null || groupBy === 'none';
  const listQuery = useInfiniteQuery({
    queryKey: ['admin', 'reports', focusKey, statusKey, reasonKey, awaitingAuthor],
    enabled: flatEnabled,
    queryFn: ({ pageParam }) =>
      listReports(adminFetch, {
        limit: REPORTS_PAGE,
        offset: pageParam,
        statuses: [...statusSel],
        reasons: [...reasonSel],
        awaitingAuthor,
        ...(focused ? focusDrillOpts(focused) : {}),
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length * REPORTS_PAGE : undefined),
    getPreviousPageParam: (_firstPage, _allPages, firstPageParam) =>
      firstPageParam > 0 ? Math.max(0, firstPageParam - REPORTS_PAGE) : undefined,
    maxPages: MAX_QUEUE_PAGES,
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const reports = listQuery.data?.pages.flatMap((p) => p.reports) ?? [];
  const visibleReports = reports.filter(
    (r) =>
      (initSel.size === 0 || initSel.has(initFlag(r))) &&
      (postSel.size === 0 || postSel.has(postFlag(r))) &&
      (authorSel.size === 0 || authorSel.has(authorFlag(r))),
  );
  const selectedInList = reports.find((r) => r.ref === selected) ?? null;
  const byRefQuery = useQuery({
    queryKey: ['admin', 'report', selected],
    queryFn: () => getReportGroup(adminFetch, selected!),
    enabled: selected !== null && !selectedInList,
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const liveReport = selectedInList ?? byRefQuery.data ?? null;
  const [heldReport, setHeldReport] = useState<AdminReportGroup | null>(null);
  useEffect(() => {
    if (liveReport) setHeldReport(liveReport);
  }, [liveReport]);
  const selectedReport =
    liveReport ?? (heldReport && heldReport.ref === selected && !byRefQuery.isError ? heldReport : null);

  const [seenInList, setSeenInList] = useState<string | null>(null);
  if (selectedInList && seenInList !== selectedInList.ref) setSeenInList(selectedInList.ref);
  const leftQueue = flatEnabled && selected !== null && !selectedInList && seenInList === selected;
  const nextCase = leftQueue ? oldestWaitingCase(visibleReports.filter((r) => r.ref !== selected)) : null;

  const listSettled = !flatEnabled || !listQuery.isLoading;
  const revealedTick = useRef(0);
  useEffect(() => {
    if (revealTick === revealedTick.current || !listSettled) return;
    revealedTick.current = revealTick;
    revealOpenedItem(detailColumnRef, listColumnRef);
  }, [revealTick, listSettled]);

  const pickedOldest = useRef(false);
  useEffect(() => {
    if (!dlOldest) {
      pickedOldest.current = false;
      return;
    }
    if (pickedOldest.current || !listQuery.data) return;
    pickedOldest.current = true;
    const oldest = oldestWaitingCase(listQuery.data.pages.flatMap((p) => p.reports));
    if (oldest) openCase(oldest.ref);
  }, [dlOldest, listQuery.data]);

  const countsQuery = useQuery({
    queryKey: ['admin', 'queue-counts'],
    queryFn: () => fetchQueueCounts(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const frozenCount = countsQuery.data?.frozenInitiatives ?? 0;
  const awaitingAuthorCount = countsQuery.data?.awaitingAuthorReply ?? 0;

  const renderRow = (r: AdminReportGroup) => (
    <ReportRow
      key={r.ref}
      r={r}
      selected={r.ref === selected}
      onSelect={() => openCase(r.ref)}
      onOpenCluster={openCluster}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('reports.admin.blindNote')}
      </div>

      {frozenCount > 0 && (
        <button
          type="button"
          onClick={showFrozen}
          className="text-left bg-danger-bg border-2 border-red text-danger-fg rounded-md px-4 py-2.5 text-[13px] hover:-translate-y-px transition-transform"
        >
          {t('reports.admin.frozenWarning', { count: frozenCount })}
        </button>
      )}

      {awaitingAuthorCount > 0 && !awaitingAuthor && (
        <button
          type="button"
          onClick={() => {
            setAwaitingAuthor(true);
            setStatusSel(new Set(STATUS_OPTIONS));
          }}
          className="text-left bg-danger-bg border-2 border-red text-danger-fg rounded-md px-4 py-2.5 text-[13px] hover:-translate-y-px transition-transform"
        >
          {t('reports.admin.awaitingAuthorBanner', { count: awaitingAuthorCount })}
        </button>
      )}
      {awaitingAuthor && (
        <div className="flex items-center justify-between gap-3 bg-surface border-2 border-red rounded-md px-4 py-2.5 text-[13px]">
          <span className="text-danger-fg">{t('reports.admin.awaitingAuthorViewing')}</span>
          <button type="button" onClick={() => setAwaitingAuthor(false)} className="text-[11px] text-gold hover:underline shrink-0">
            {t('reports.admin.awaitingAuthorClear')}
          </button>
        </div>
      )}

      <RefLookup onOpen={openCase} notFound={byRefQuery.isError} />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div ref={listColumnRef} className="md:col-span-1">
          <h2 className="font-display text-lg font-semibold mb-2">{t('reports.admin.listHeading')}</h2>

          {focused ? (
            <div className="bg-surface border border-border rounded-md px-3 py-2 mb-3">
              <div className="text-[12px] text-text mb-2">
                {focused.kind === 'author'
                  ? t('reports.admin.clusterViewingAuthor', { tag: focused.tag })
                  : focused.kind === 'organizer'
                    ? t('reports.admin.clusterViewingOrganizer', { tag: focused.tag })
                    : t('reports.admin.clusterViewingInitiative', { tag: focused.tag })}
              </div>
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={closeCluster} className="text-[11px] text-gold hover:underline">
                  {t('reports.admin.clusterBack')}
                </button>
                <CopyLinkButton
                  link={
                    focused.kind === 'author'
                      ? authorClusterLink(focused.authorRef)
                      : focused.kind === 'organizer'
                        ? organizerClusterLink(focused.initiativeRef)
                        : initiativeClusterLink(focused.initiativeRef)
                  }
                  label={t('reports.admin.copyClusterLink')}
                />
              </div>
            </div>
          ) : (
            <div className="mb-2">
              <GroupToggle value={groupBy} onChange={setGroupBy} />
            </div>
          )}

          {(focused || groupBy === 'none') && (
            <div className="flex flex-col gap-2 mb-3">
                <FilterGroup
                  label={t('reports.admin.filterStatus')}
                  options={STATUS_OPTIONS}
                  selected={statusSel}
                  labelFor={(s) => t(`reports.admin.status.${s}`)}
                  onToggle={(s) => setStatusSel((cur) => toggle(cur, s))}
                />
                <FilterGroup
                  label={t('reports.admin.filterReason')}
                  options={REASON_OPTIONS}
                  selected={reasonSel}
                  labelFor={(r) => t(`reports.admin.reason.${r}`)}
                  onToggle={(r) => setReasonSel((cur) => toggle(cur, r))}
                />
                <FilterGroup
                  label={t('reports.admin.filterInitiative')}
                  options={INIT_OPTIONS}
                  selected={initSel}
                  labelFor={(v) => t(`reports.admin.initFlag.${v}`)}
                  onToggle={(v) => setInitSel((cur) => toggle(cur, v))}
                />
                <FilterGroup
                  label={t('reports.admin.filterPost')}
                  options={POST_OPTIONS}
                  selected={postSel}
                  labelFor={(v) => t(`reports.admin.postFlag.${v}`)}
                  onToggle={(v) => setPostSel((cur) => toggle(cur, v))}
                />
                <FilterGroup
                  label={t('reports.admin.filterAuthor')}
                  options={AUTHOR_OPTIONS}
                  selected={authorSel}
                  labelFor={(v) => t(`reports.admin.authorFlag.${v}`)}
                  onToggle={(v) => setAuthorSel((cur) => toggle(cur, v))}
                />
            </div>
          )}

          {focused || groupBy === 'none' ? (
            <>
              {listQuery.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
              {listQuery.isError && (
                <p role="alert" className="text-danger-fg text-sm">
                  {t('reports.admin.loadError')}
                </p>
              )}
              {!listQuery.isLoading && !listQuery.isError && visibleReports.length === 0 && (
                <p className="text-muted text-sm">{t('reports.admin.empty')}</p>
              )}
              <div className="flex flex-col gap-2 max-h-[70vh] overflow-y-auto pr-1">
                {listQuery.hasPreviousPage && (
                  <Button
                    variant="ghost"
                    onClick={() => void listQuery.fetchPreviousPage()}
                    disabled={listQuery.isFetchingPreviousPage}
                  >
                    {listQuery.isFetchingPreviousPage ? t('reports.admin.loadingMore') : t('data.loadEarlier')}
                  </Button>
                )}
                {visibleReports.map(renderRow)}
                {listQuery.hasNextPage && (
                  <Button
                    variant="ghost"
                    onClick={() => void listQuery.fetchNextPage()}
                    disabled={listQuery.isFetchingNextPage}
                  >
                    {listQuery.isFetchingNextPage ? t('reports.admin.loadingMore') : t('reports.admin.loadMore')}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <ClusterList by={groupBy} onOpen={openCluster} />
          )}
        </div>

        <div ref={detailColumnRef} data-opened-item="" className="md:col-span-2 scroll-mt-4">
          {selectedReport ? (
            <ReportDetail
              key={selectedReport.ref}
              report={selectedReport}
              onOpenNext={nextCase ? () => openCase(nextCase.ref) : undefined}
            />
          ) : (
            <Card>
              <p className="text-muted text-sm">{t('reports.admin.selectPrompt')}</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
