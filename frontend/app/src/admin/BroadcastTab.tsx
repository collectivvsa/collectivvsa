// The operator console's broadcast tab: write a message for every member of every group, and retract or
// restore past ones. The operator chooses no recipients.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { createBroadcast, listBroadcasts, setBroadcastActive } from '../api/admin';
import type { Broadcast, BroadcastLevel } from '../api/types';
import { jumpToPost } from '../features/feed/threadView';
import { useAdminAuth } from './AdminAuthContext';
import { formatDateTime } from '../i18n/dates';

const ROW_ANCHOR = 'broadcast';

const BROADCASTS_PAGE = 100;

function formatTime(iso: string): string {
  return formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function BroadcastListRow({
  broadcast,
  onToggle,
  busy,
  error,
}: {
  broadcast: Broadcast;
  onToggle: (active: boolean) => void;
  busy: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const warning = broadcast.level === 'warning';
  return (
    <div
      id={`${ROW_ANCHOR}-${broadcast.id}`}
      className={`border-2 rounded-md px-3 py-2 ${
        broadcast.active ? 'border-border bg-bg' : 'border-border/50 bg-surface opacity-70'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide font-bold">
          {warning ? (
            <Mark name="warning" className="h-4 w-auto shrink-0" />
          ) : (
            <Mark name="info" className="h-4 w-auto shrink-0 opacity-70" fill="var(--mark-neutral)" />
          )}
          {warning ? t('broadcast.admin.levelWarning') : t('broadcast.admin.levelInfo')}
          {!broadcast.active && <span className="text-muted"> · {t('broadcast.admin.retracted')}</span>}
        </span>
        <Button variant="ghost" onClick={() => onToggle(!broadcast.active)} disabled={busy}>
          {broadcast.active ? t('broadcast.admin.retractCta') : t('broadcast.admin.restoreCta')}
        </Button>
      </div>
      <div className="text-sm whitespace-pre-wrap">{broadcast.body}</div>
      <div className="text-[11px] text-muted mt-1">
        {formatTime(broadcast.createdAt)}
        {broadcast.expiresAt && (
          <>
            {' · '}
            {t('broadcast.admin.expiresLabel')} {formatTime(broadcast.expiresAt)}
          </>
        )}
      </div>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-3 py-2 mt-2 text-sm">
          {error}
        </div>
      )}
    </div>
  );
}

export function BroadcastTab() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [level, setLevel] = useState<BroadcastLevel>('info');
  const [expiry, setExpiry] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [arrivingId, setArrivingId] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState(false);

  const listQuery = useQuery({
    queryKey: ['admin', 'broadcasts'],
    queryFn: () => listBroadcasts(adminFetch, { limit: BROADCASTS_PAGE }),
    refetchInterval: 30_000,
    retry: false,
  });

  // Sends the text, the level (information or warning) and an optional expiry time, after a confirmation.
  // The server also passes a warning to the notification sender.
  const create = useMutation({
    mutationFn: () =>
      createBroadcast(adminFetch, {
        body: body.trim(),
        level,
        expiresAt: expiry ? new Date(expiry).toISOString() : null,
      }),
    onSuccess: (sent) => {
      setBody('');
      setExpiry('');
      setLevel('info');
      setConfirming(false);
      setError('');
      setSentNote(true);
      setArrivingId(sent.id);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'broadcasts'] });
    },
    onError: (err) => setError(describeError(t, err, 'admin.dashboard.error')),
  });

  // Retracting hides a broadcast from members, and restoring shows it again.
  const toggle = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => setBroadcastActive(adminFetch, id, active),
    onSuccess: () => {
      setRowError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'broadcasts'] });
    },
    onError: (err, { id }) => setRowError({ id, message: describeError(t, err, 'admin.dashboard.error') }),
  });

  const broadcasts = listQuery.data?.broadcasts ?? [];

  const arrived = arrivingId !== null && broadcasts.some((b) => b.id === arrivingId);
  useEffect(() => {
    if (!arrived || !arrivingId) return;
    const id = arrivingId;
    setArrivingId(null);
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      jumpToPost(id, ROW_ANCHOR);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(land);
    window.setTimeout(land, 60);
  }, [arrived, arrivingId]);

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-2.5 text-[13px]">
        {t('broadcast.admin.blindNote')}
      </div>

      <Card>
        <h2 className="font-display text-lg font-semibold mb-1">{t('broadcast.admin.composeHeading')}</h2>
        <p className="text-muted text-[13px] mb-3">{t('broadcast.admin.composeIntro')}</p>
        <div className="flex flex-col gap-3">
          <Field label={t('broadcast.admin.bodyLabel')} htmlFor="broadcast-body">
            <textarea
              id="broadcast-body"
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setConfirming(false);
                setSentNote(false);
              }}
              rows={4}
              maxLength={4000}
              className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
              placeholder={t('broadcast.admin.bodyPlaceholder')}
            />
          </Field>
          <div className="flex flex-wrap gap-4">
            <Field label={t('broadcast.admin.levelLabel')} htmlFor="broadcast-level">
              <select
                id="broadcast-level"
                value={level}
                onChange={(e) => setLevel(e.target.value as BroadcastLevel)}
                className="font-body bg-bg border border-border text-text px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold"
              >
                <option value="info">{t('broadcast.admin.levelInfoOption')}</option>
                <option value="warning">{t('broadcast.admin.levelWarningOption')}</option>
              </select>
            </Field>
            <Field label={t('broadcast.admin.expiryLabel')} htmlFor="broadcast-expiry">
              <input
                id="broadcast-expiry"
                type="datetime-local"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                className="font-body bg-bg border border-border text-text px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold"
              />
            </Field>
          </div>
          <p className="text-muted text-[13px]">
            {level === 'warning' ? t('broadcast.admin.levelHintWarning') : t('broadcast.admin.levelHintInfo')}
          </p>

          {error && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 text-sm">
              {error}
            </div>
          )}

          {confirming ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[13px] text-danger-fg font-semibold">{t('broadcast.admin.confirmPrompt')}</span>
              <Button onClick={() => create.mutate()} disabled={create.isPending}>
                {create.isPending ? t('broadcast.admin.sendCtaBusy') : t('broadcast.admin.confirmCta')}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={create.isPending}>
                {t('broadcast.admin.cancelCta')}
              </Button>
            </div>
          ) : (
            <div>
              <Button
                onClick={() => {
                  setError('');
                  setConfirming(true);
                }}
                disabled={!body.trim()}
              >
                {t('broadcast.admin.sendCta')}
              </Button>
            </div>
          )}
          {sentNote && (
            <p role="status" className="text-success-fg text-[13px] font-semibold">
              {t('broadcast.admin.sentNote')}
            </p>
          )}
        </div>
      </Card>

      <div>
        <h2 className="font-display text-lg font-semibold mb-2">{t('broadcast.admin.listHeading')}</h2>
        {listQuery.isLoading && <p className="text-muted text-sm">{t('admin.dashboard.loading')}</p>}
        {listQuery.isError && (
          <p role="alert" className="text-danger-fg text-sm">
            {t('admin.dashboard.error', {
              code: listQuery.error instanceof ApiError ? listQuery.error.code : 'unknown',
            })}
          </p>
        )}
        {!listQuery.isLoading && !listQuery.isError && broadcasts.length === 0 && (
          <p className="text-muted text-sm">{t('broadcast.admin.empty')}</p>
        )}
        <div className="flex flex-col gap-2">
          {broadcasts.map((b) => (
            <BroadcastListRow
              key={b.id}
              broadcast={b}
              onToggle={(active) => {
                setRowError(null);
                toggle.mutate({ id: b.id, active });
              }}
              busy={toggle.isPending}
              error={rowError?.id === b.id ? rowError.message : undefined}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
