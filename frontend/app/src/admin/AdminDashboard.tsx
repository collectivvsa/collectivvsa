// The operator console after sign-in: the overview, request log, support inbox, reports, broadcasts, team
// chat, Team tab and settings. The open tab and any case a pasted link opens are kept in the address bar.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, TabPanel, Tabs } from '../components/ui';
import { LanguageToggle } from '../components/LanguageToggle';
import { routeInfoKey } from './routeInfo';
import { ThemeToggle } from '../components/ThemeToggle';
import { Tip as TouchTip } from '../components/ui/Tip';
import { useAnchorReset } from '../features/chat/anchorMode';
import { ApiError } from '../api/client';
import {
  fetchAdminMetrics,
  fetchAdminSystem,
  fetchQueueCounts,
  listOperatorChat,
  type AdminInitiativeActivity,
  type AdminQueueHealth,
} from '../api/admin';
import { SupportInbox } from './SupportInbox';
import { BroadcastTab } from './BroadcastTab';
import { ReportsInbox } from './ReportsInbox';
import { OperatorChat, OPERATOR_CHAT_READ_KEY } from './OperatorChat';
import { OperatorSettings } from './OperatorSettings';
import { TeamTab } from './TeamTab';
import { RequestsTab } from './RequestsTab';
import { AppearancePicks } from './AppearancePicks';
import { countUnread, peekReadMarker } from '../features/feed/useReadMarker';
import { useAdminAuth } from './AdminAuthContext';
import { formatNumber, formatTime } from '../i18n/dates';

const REFETCH_MS = 15_000;

const fmt = (n: number): string => formatNumber(n);

function activityToRecord(a: AdminInitiativeActivity): Record<string, number> {
  return {
    gatheringOnly: a.gatheringOnly,
    strikeScheduled: a.strikeScheduled,
    strikeUnderway: a.strikeUnderway,
    meetingScheduled: a.meetingScheduled,
  };
}

function sumOf(counts: Record<string, number>): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function Tip({
  tip,
  heading,
  children,
  className = '',
}: {
  tip: string | string[];
  heading: string;
  children: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {children}
      <TouchTip
        trigger={<Mark name="info" className="h-4 w-auto shrink-0 opacity-60" fill="var(--mark-neutral)" />}
        triggerLabel={t('admin.dashboard.tipTrigger', { label: heading })}
        heading={heading}
        lines={Array.isArray(tip) ? tip : [tip]}
      />
    </span>
  );
}

function HealthPill({ ok, okLabel, downLabel }: { ok: boolean; okLabel: string; downLabel: string }) {
  return (
    <span
      className={`font-body text-xs font-bold px-2 py-0.5 rounded-sm uppercase tracking-wide border-2 ${
        ok ? 'text-teal border-teal' : 'text-red border-red'
      }`}
    >
      {ok ? okLabel : downLabel}
    </span>
  );
}

function Stat({ label, value, tip }: { label: string; value: number; tip: string }) {
  return (
    <div className="border-2 border-border rounded-md bg-bg px-4 py-3 shadow-[3px_3px_0_var(--color-border)]">
      <div className="font-display text-2xl font-bold leading-none">{fmt(value)}</div>
      <Tip tip={tip} heading={label} className="font-mono text-[11px] uppercase tracking-wide text-muted mt-1.5">
        {label}
      </Tip>
    </div>
  );
}

function prettifyKey(key: string): string {
  const spaced = key.split('_').join(' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function Distribution({
  title,
  tip,
  data,
  labelFor,
  note,
}: {
  title: string;
  tip: string;
  data: Record<string, number>;
  note?: string;
  labelFor?: (key: string) => string;
}) {
  const entries = Object.entries(data);
  return (
    <div>
      <Tip tip={tip} heading={title} className="font-mono text-[11px] uppercase tracking-wide text-muted mb-1.5">
        {title}
      </Tip>
      {note && <p className="text-[11px] text-muted leading-snug mb-1.5 normal-case">{note}</p>}
      {entries.length === 0 ? (
        <div className="text-muted text-sm">—</div>
      ) : (
        <ul className="flex flex-col gap-1">
          {entries.map(([k, v]) => (
            <li key={k} className="flex justify-between gap-4 text-sm">
              <span>{labelFor ? labelFor(k) : prettifyKey(k)}</span>
              <span className="font-mono font-bold">{fmt(v)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function QueueRow({ queue }: { queue: AdminQueueHealth }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-border rounded-sm bg-bg px-3 py-2">
      <span className="font-mono text-sm font-bold">{queue.name}</span>
      <div className="flex items-center gap-3 font-mono text-xs text-muted">
        <span>
          {queue.waiting} {t('admin.dashboard.system.queueWaiting')}
        </span>
        <span>
          {queue.active} {t('admin.dashboard.system.queueActive')}
        </span>
        <span className={queue.failed > 0 ? 'text-red font-bold' : ''}>
          {queue.failed} {t('admin.dashboard.system.queueFailed')}
        </span>
        {queue.stuck ? (
          <span className="text-red border-2 border-red rounded-sm px-1.5 py-0.5 font-bold uppercase">
            {t('admin.dashboard.system.stuck')}
          </span>
        ) : (
          <HealthPill ok okLabel={t('admin.dashboard.system.healthy')} downLabel="" />
        )}
      </div>
    </div>
  );
}

type AdminTab = 'overview' | 'requests' | 'support' | 'broadcast' | 'reports' | 'chat' | 'team' | 'settings';
const ADMIN_TABS: AdminTab[] = ['overview', 'requests', 'support', 'reports', 'broadcast', 'chat', 'team', 'settings'];

// Tab badges are polled every 15 seconds: open reports, threads awaiting a reply, and teammates' messages
// newer than this browser's read mark.
export function AdminDashboard() {
  const { t } = useTranslation();
  const { logout, adminFetch } = useAdminAuth();

  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const tab: AdminTab = ADMIN_TABS.includes(rawTab as AdminTab) ? (rawTab as AdminTab) : 'overview';
  useAnchorReset(tab === 'support' || tab === 'chat');
  const setTab = (next: AdminTab) => {
    setSearchParams(next === 'overview' ? {} : { tab: next });
  };

  const pickOldest = searchParams.get('pick') === 'oldest';
  const reportsDeepLink = {
    ref: searchParams.get('ref') ?? undefined,
    cluster: (searchParams.get('cluster') as 'author' | 'initiative' | 'organizer' | null) ?? undefined,
    authorRef: searchParams.get('authorRef') ?? undefined,
    initiativeRef: searchParams.get('initiativeRef') ?? undefined,
    view: searchParams.get('view') === 'frozen' ? ('frozen' as const) : undefined,
    openOldestWaiting: pickOldest,
  };
  const supportDeepLink = { handle: searchParams.get('handle') ?? undefined, openOldestWaiting: pickOldest };

  const counts = useQuery({
    queryKey: ['admin', 'queue-counts'],
    queryFn: () => fetchQueueCounts(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const chatRecent = useQuery({
    queryKey: ['admin', 'operator-chat', 'recent'],
    queryFn: () => listOperatorChat(adminFetch, { limit: 50 }),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const unreadChat = countUnread(
    chatRecent.data ?? [],
    peekReadMarker(OPERATOR_CHAT_READ_KEY),
    (m) => m.createdAt,
    (m) => !m.own,
  );

  const badges: Partial<Record<AdminTab, number>> = {
    support: counts.data?.awaitingSupport ?? 0,
    reports: counts.data?.openReports ?? 0,
    chat: unreadChat,
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="font-display text-2xl font-bold">{t('admin.dashboard.title')}</h1>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void logout()}
            aria-label={t('admin.dashboard.signOut')}
            title={t('admin.dashboard.signOut')}
            className="mark-lift flex items-center justify-center gap-1 border-0 bg-transparent p-0 cursor-pointer"
          >
            <Mark name="logout" className="h-[30px] w-auto" />
          </button>
        </div>
      </div>

      <Tabs
        tab={tab}
        onChange={setTab}
        badges={badges}
        tabs={
          [
            ['overview', t('admin.dashboard.tabOverview')],
            ['requests', t('admin.dashboard.tabRequests')],
            ['support', t('admin.dashboard.tabSupport')],
            ['reports', t('admin.dashboard.tabReports')],
            ['broadcast', t('admin.dashboard.tabBroadcast')],
            ['chat', t('admin.dashboard.tabChat')],
            ['team', t('admin.dashboard.tabTeam')],
            ['settings', t('admin.dashboard.tabSettings')],
          ] as [AdminTab, string][]
        }
      />

      {tab === 'overview' && (
        <TabPanel tabKey="overview">
          <OverviewTab />
        </TabPanel>
      )}
      {tab === 'requests' && (
        <TabPanel tabKey="requests">
          <RequestsTab />
        </TabPanel>
      )}
      {tab === 'support' && (
        <TabPanel tabKey="support">
          <SupportInbox deepLink={supportDeepLink} />
        </TabPanel>
      )}
      {tab === 'reports' && (
        <TabPanel tabKey="reports">
          <ReportsInbox deepLink={reportsDeepLink} />
        </TabPanel>
      )}
      {tab === 'broadcast' && (
        <TabPanel tabKey="broadcast">
          <BroadcastTab />
        </TabPanel>
      )}
      {tab === 'chat' && (
        <TabPanel tabKey="chat">
          <OperatorChat />
        </TabPanel>
      )}
      {tab === 'team' && (
        <TabPanel tabKey="team">
          <TeamTab />
        </TabPanel>
      )}
      {tab === 'settings' && (
        <TabPanel tabKey="settings">
          <OperatorSettings />
        </TabPanel>
      )}
    </div>
  );
}

function AttentionTile({ label, value, alert, onClick }: { label: string; value: number; alert?: boolean; onClick: () => void }) {
  const hot = Boolean(alert) && value > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left border-2 rounded-md px-4 py-3 shadow-[3px_3px_0_var(--color-border)] transition-colors ${
        hot ? 'border-red bg-danger-bg' : 'border-border bg-bg hover:border-gold'
      }`}
    >
      <div className={`font-display text-2xl font-bold leading-none ${hot ? 'text-red' : ''}`}>{fmt(value)}</div>
      <div className="font-mono text-[11px] uppercase tracking-wide text-muted mt-1.5">{label}</div>
    </button>
  );
}

// The overview: counts across all groups, cases that need attention and system health, polled every 15
// seconds. The server sends totals only, never a row for one group or member.
function OverviewTab() {
  const { t, i18n } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const [, setSearchParams] = useSearchParams();

  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const metrics = useQuery({
    queryKey: ['admin', 'metrics'],
    queryFn: () => fetchAdminMetrics(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const system = useQuery({
    queryKey: ['admin', 'system'],
    queryFn: () => fetchAdminSystem(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const counts = useQuery({
    queryKey: ['admin', 'queue-counts'],
    queryFn: () => fetchQueueCounts(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });

  const errCode = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
  const tip = (key: string) => t(`admin.dashboard.tips.${key}`);

  return (
    <div>
      <div className="flex items-center justify-end mb-4">
        <Button
          variant="ghost"
          onClick={() => {
            void metrics.refetch();
            void system.refetch();
            void counts.refetch();
          }}
        >
          {t('admin.dashboard.refresh')}
        </Button>
      </div>

      {counts.data && (
        <Card className="mb-6">
          <h2 className="font-display text-lg font-semibold mb-3">{t('admin.dashboard.attention.heading')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <AttentionTile
              label={t('admin.dashboard.attention.openReports')}
              value={counts.data.openReports}
              onClick={() => setSearchParams({ tab: 'reports', pick: 'oldest' })}
            />
            <AttentionTile
              label={t('admin.dashboard.attention.awaitingSupport')}
              value={counts.data.awaitingSupport}
              onClick={() => setSearchParams({ tab: 'support', pick: 'oldest' })}
            />
            <AttentionTile
              label={t('admin.dashboard.attention.frozen')}
              value={counts.data.frozenInitiatives}
              alert
              onClick={() => setSearchParams({ tab: 'reports', view: 'frozen' })}
            />
          </div>
        </Card>
      )}

      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 mb-6 text-[13px]">
        {t('admin.dashboard.aggregateNote')}
      </div>

      <Card className="mb-6">
        <h2 className="font-display text-lg font-semibold mb-3">{t('admin.dashboard.system.heading')}</h2>
        {system.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
        {system.isError && (
          <p role="alert" className="text-danger-fg text-sm">
            {t('admin.dashboard.error', { code: errCode(system.error) })}
          </p>
        )}
        {system.data && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="flex items-center gap-2 text-sm">
                <Tip tip={tip('database')} heading={t('admin.dashboard.system.database')}>{t('admin.dashboard.system.database')}</Tip>
                <HealthPill
                  ok={system.data.db === 'ok'}
                  okLabel={t('admin.dashboard.system.healthy')}
                  downLabel={t('admin.dashboard.system.down')}
                />
              </span>
              <span className="flex items-center gap-2 text-sm">
                <Tip tip={tip('redis')} heading={t('admin.dashboard.system.redis')}>{t('admin.dashboard.system.redis')}</Tip>
                <HealthPill
                  ok={system.data.redis === 'ok'}
                  okLabel={t('admin.dashboard.system.healthy')}
                  downLabel={t('admin.dashboard.system.down')}
                />
              </span>
              <Tip tip={tip('version')} heading={t('admin.dashboard.system.version')} className="font-mono text-xs text-muted">
                {t('admin.dashboard.system.version')} {system.data.version}
              </Tip>
              <Tip tip={tip('uptime')} heading={t('admin.dashboard.system.uptime')} className="font-mono text-xs text-muted">
                {t('admin.dashboard.system.uptime')} {formatUptime(system.data.uptimeSeconds)}
              </Tip>
            </div>

            <div>
              <Tip tip={tip('queues')} heading={t('admin.dashboard.system.queues')} className="font-mono text-[11px] uppercase tracking-wide text-muted mb-1.5">
                {t('admin.dashboard.system.queues')}
              </Tip>
              <div className="flex flex-col gap-2">
                {system.data.queues.map((q) => (
                  <QueueRow key={q.name} queue={q} />
                ))}
              </div>
            </div>

            <div>
              <Tip
                tip={[
                  tip('errorRates'),
                  tip('status2xx'),
                  tip('status3xx'),
                  tip('status4xx'),
                  tip('status5xx'),
                ]}
                heading={t('admin.dashboard.system.errorRates')}
                className="font-mono text-[11px] uppercase tracking-wide text-muted mb-1.5"
              >
                {t('admin.dashboard.system.errorRates')}
              </Tip>
              {system.data.errorRates.length === 0 ? (
                <div className="text-muted text-sm">{t('admin.dashboard.system.noErrors')}</div>
              ) : (
                <ul className="flex flex-col divide-y divide-border/50">
                  {system.data.errorRates.map((e) => {
                    const infoKey = routeInfoKey(e.route, (slug) => i18n.exists('admin.routeInfo.' + slug));
                    return (
                      <li key={`${e.route} ${e.statusClass}`} className="flex justify-between gap-4 py-1 font-mono text-xs">
                        <Tip
                          tip={t(`admin.routeInfo.${infoKey}`)}
                          heading={e.route}
                          className="min-w-0"
                        >
                          <span className="truncate">{e.route}</span>
                        </Tip>
                        <span className={`shrink-0 ${e.statusClass.startsWith('5') ? 'text-red font-bold' : ''}`}>
                          {e.statusClass} · {e.count}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="font-display text-lg font-semibold mb-3">{t('admin.dashboard.usage.heading')}</h2>
        {metrics.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
        {metrics.isError && (
          <p role="alert" className="text-danger-fg text-sm">
            {t('admin.dashboard.error', { code: errCode(metrics.error) })}
          </p>
        )}
        {metrics.data && (
          <div className="flex flex-col gap-6">
            <p className="text-muted text-[11px] -mb-3">
              {t('admin.dashboard.usage.asOf', { time: formatTime(metrics.data.generatedAt) })}
            </p>
            <div className="flex flex-col gap-5">
              <div>
                <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted mb-1">
                  {t('admin.dashboard.usage.sectionLive')}
                </h3>
                <p className="text-[11px] text-muted leading-snug mb-3">{t('admin.dashboard.usage.sectionLiveNote')}</p>

                <div className="flex flex-col gap-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Stat label={t('admin.dashboard.usage.totalInitiatives')} value={metrics.data.initiatives.total} tip={tip('totalInitiatives')} />
                    <Stat label={t('admin.dashboard.usage.created24h')} value={metrics.data.initiatives.createdLast24h} tip={tip('created24h')} />
                    <Stat label={t('admin.dashboard.usage.nearingDelete')} value={metrics.data.initiatives.nearingAutoDelete} tip={tip('nearingDelete')} />
                    <Stat label={t('admin.dashboard.usage.totalParticipants')} value={metrics.data.participants.total} tip={tip('totalParticipants')} />
                    <Stat label={t('admin.dashboard.usage.newParticipants24h')} value={metrics.data.participants.newLast24h} tip={tip('newParticipants24h')} />
                    {metrics.data.participants.organizerSeats !== undefined && (
                      <Stat label={t('admin.dashboard.usage.organizerSeats')} value={metrics.data.participants.organizerSeats} tip={tip('organizerSeats')} />
                    )}
                    <Stat label={t('admin.dashboard.usage.posts')} value={metrics.data.engagement.posts} tip={tip('posts')} />
                    <Stat label={t('admin.dashboard.usage.pledges')} value={metrics.data.engagement.pledges} tip={tip('pledges')} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
                    <Distribution
                      title={t('admin.dashboard.usage.activity')}
                      tip={tip('activity')}
                      data={activityToRecord(metrics.data.initiatives.activity)}
                      labelFor={(k) => t(`admin.dashboard.activity.${k}`)}
                    />
                    <Distribution
                      title={t('admin.dashboard.usage.notifyOptIn')}
                      tip={tip('notifyOptIn')}
                      data={metrics.data.participants.notifyOptIn}
                      labelFor={(k) => t(`admin.dashboard.notify.${k}`, { defaultValue: prettifyKey(k) })}
                    />
                  </div>

                  {metrics.data.coOrganizers && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Stat
                        label={t('admin.dashboard.usage.coOrgInitiatives')}
                        value={metrics.data.coOrganizers.initiativesWithCoOrganizers}
                        tip={tip('coOrgInitiatives')}
                      />
                      <Stat label={t('admin.dashboard.usage.coOrgAccepted')} value={metrics.data.coOrganizers.accepted} tip={tip('coOrgAccepted')} />
                      <Stat label={t('admin.dashboard.usage.coOrgPending')} value={metrics.data.coOrganizers.pending} tip={tip('coOrgPending')} />
                      <Stat label={t('admin.dashboard.usage.coOrgDeclined')} value={metrics.data.coOrganizers.declined} tip={tip('coOrgDeclined')} />
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Stat label={t('admin.dashboard.usage.strikesScheduled')} value={metrics.data.engagement.strikesScheduled} tip={tip('strikesScheduled')} />
                    <Stat label={t('admin.dashboard.usage.meetingsScheduled')} value={metrics.data.engagement.meetingsScheduled} tip={tip('meetingsScheduled')} />
                    <Stat label={t('admin.dashboard.usage.strikeCommitments')} value={metrics.data.engagement.strikeCommitments} tip={tip('strikeCommitments')} />
                  </div>
                </div>
              </div>

              <div className="border-t-2 border-border pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted">
                    {t('admin.dashboard.usage.sectionSinceLaunch')}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setAppearanceOpen(true)}
                    className="font-body text-xs font-semibold px-2.5 py-1 rounded-sm border-2 border-border bg-bg cursor-pointer shadow-[2px_2px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
                  >
                    {t('admin.appearance.openCta')}
                  </button>
                </div>
                <p className="text-[11px] text-muted leading-snug mb-3">{t('admin.dashboard.cumulativeNote')}</p>

                <div className="flex flex-col gap-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Stat
                      label={t('admin.dashboard.usage.initiativesEver')}
                      value={sumOf(metrics.data.initiatives.byVerificationMethod)}
                      tip={tip('initiativesEver')}
                    />
                    <Stat
                      label={t('admin.dashboard.usage.initiativesGone')}
                      value={Math.max(0, sumOf(metrics.data.initiatives.byVerificationMethod) - metrics.data.initiatives.total)}
                      tip={tip('initiativesGone')}
                    />
                    {metrics.data.participants.accountsEver !== undefined && (
                      <Stat
                        label={t('admin.dashboard.usage.accountsEver')}
                        value={metrics.data.participants.accountsEver}
                        tip={tip('accountsEver')}
                      />
                    )}
                    <Stat label={t('admin.dashboard.usage.drivesStarted')} value={metrics.data.initiatives.unionDrivesStarted} tip={tip('drivesStarted')} />
                    <Stat label={t('admin.dashboard.usage.existingUnion')} value={metrics.data.initiatives.withExistingUnion} tip={tip('existingUnion')} />
                    <Stat label={t('admin.dashboard.usage.polls')} value={metrics.data.engagement.polls} tip={tip('polls')} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
                    <Distribution
                      title={t('admin.dashboard.usage.byMethod')}
                      tip={tip('byMethod')}
                      data={metrics.data.initiatives.byVerificationMethod}
                      labelFor={(k) => t(`admin.dashboard.method.${k}`, { defaultValue: prettifyKey(k) })}
                    />
                    <Distribution
                      title={t('admin.dashboard.usage.byIndustry')}
                      tip={tip('byIndustry')}
                      data={metrics.data.initiatives.byIndustry}
                      labelFor={(k) => t(`industry.${k}`, { defaultValue: prettifyKey(k) })}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Card>

      <AppearancePicks open={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </div>
  );
}
