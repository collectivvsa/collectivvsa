// The shifts of a strike, on the group's strike card and on the verified-only one. Whoever sees the strike
// sees each shift's times, note and number signed up, never who. Each member sees which shifts they signed
// up for.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import {
  addStrikeShift,
  getStrikeShifts,
  removeStrikeShift,
  signUpForShift,
  strikeShiftsKey,
  withdrawFromShift,
  type ShiftScope,
} from '../../api/strikeShifts';
import { getInitiative } from '../../api/initiatives';
import { ApiError, describeError } from '../../api/client';
import { Mark } from '../../components/marks';
import { formatTime } from '../../i18n/dates';
import { splitPart } from '../vouch/splitCount';
import { isEventOver } from '../eventOver';
import { OpenedText } from '../eventDetails';
import { shiftPlace } from '../../crypto/postBinding';
import { shiftNoteBody, TEXT_LIMITS } from '../feed/sealedComposer';
import { sealingLockedMessage } from '../feed/composerError';
import { refreshVerifiedEvents } from '../verified/eventChannel';

function when(t: (k: string, o?: Record<string, unknown>) => string, startsAt: string, endsAt: string): string {
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  return t('shifts.when', { start: formatTime(startsAt, time), end: formatTime(endsAt, time) });
}

function localDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const LINK = 'bg-transparent border-none p-0 text-teal text-xs underline underline-offset-2 cursor-pointer';
const INPUT = 'rounded-md border-2 border-border bg-surface px-2 py-1 text-sm text-text';

export function StrikeShifts({
  initiativeId,
  scope,
  strikeStart,
  strikeEnd = null,
  windingDown = false,
}: {
  initiativeId: string;
  scope: ShiftScope;
  strikeStart: string;
  strikeEnd?: string | null;
  windingDown?: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const formId = useId();
  const listId = useId();
  const key = strikeShiftsKey(initiativeId, scope);
  const query = useQuery({
    queryKey: key,
    queryFn: () => getStrikeShifts(authFetch, initiativeId, scope),
    refetchInterval: 60_000,
  });
  const { data: initiative } = useQuery({ queryKey: ['initiative', initiativeId], queryFn: () => getInitiative(initiativeId, authFetch) });
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });
  const onError = (err: unknown) => setError(describeError(t, err, 'organizerFeed.errorGeneric'));
  // Signing up for a shift, or taking it back, until the shift starts. While a policy acceptance is owed,
  // only taking back is open.
  const toggle = useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }): Promise<void> => {
      await (on ? signUpForShift(authFetch, id) : withdrawFromShift(authFetch, id));
    },
    onSuccess: () => {
      setError('');
      refresh();
      if (scope === 'verified') refreshVerifiedEvents(queryClient, initiativeId);
      else {
        void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
        void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
      }
    },
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => removeStrikeShift(authFetch, id), onSuccess: refresh, onError });
  // The organizers add shifts within the strike's own day. A note is sealed in the browser with the group
  // key, or for a verified-only strike with the Verified chat key.
  const add = useMutation({
    mutationFn: async ({ note: written, ...shift }: { startsAt: string; endsAt: string; note: string }) =>
      addStrikeShift(authFetch, initiativeId, { scope, ...shift, ...(await shiftNoteBody(initiativeId, scope, written, shift)) }),
    onSuccess: () => {
      setStart('');
      setEnd('');
      setNote('');
      setError('');
      setAdding(false);
      setOpen(true);
      refresh();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.code === 'shift_outside_strike'
          ? t('shifts.errorTimes')
          : (sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric')),
      ),
  });

  if (!query.data) return null;
  const { shifts, canManage } = query.data;
  // Once the strike's day is over no shift is added or removed, and the list keeps its totals.
  const over = isEventOver(strikeStart, strikeEnd);
  const canAdd = canManage && !windingDown && !over;
  const canRemove = canManage && !over;
  if (shifts.length === 0 && !canAdd) return null;
  const mineCount = shifts.filter((s) => s.mine).length;
  const spacing = 'mt-2 mb-4 last:mb-0';

  function submit() {
    const day = localDate(strikeStart);
    const startsAt = start ? new Date(`${day}T${start}`) : null;
    const endsAt = end ? new Date(`${day}T${end}`) : null;
    if (!startsAt || !endsAt || !(startsAt < endsAt) || startsAt < new Date(strikeStart) || startsAt.getTime() <= Date.now()) {
      setError(t('shifts.errorTimes'));
      return;
    }
    add.mutate({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), note });
  }

  const form = adding && canAdd && (
    <fieldset className="border-0 p-0 mt-2" data-testid="add-shift">
      <legend className="sr-only">{t('shifts.addCta')}</legend>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-muted flex flex-col gap-0.5" htmlFor={`${formId}-start`}>
          {t('shifts.startLabel')}
          <input id={`${formId}-start`} type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} className={INPUT} />
        </label>
        <label className="text-[11px] text-muted flex flex-col gap-0.5" htmlFor={`${formId}-end`}>
          {t('shifts.endLabel')}
          <input id={`${formId}-end`} type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} className={INPUT} />
        </label>
        <label className="text-[11px] text-muted flex flex-col gap-0.5 grow min-w-[9rem]" htmlFor={`${formId}-note`}>
          {t('shifts.noteLabel')}
          <input id={`${formId}-note`} type="text" maxLength={TEXT_LIMITS.note} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} />
        </label>
      </div>
      <div className="flex items-center gap-3 mt-2">
        <button type="button" className="mark-lift text-xs px-3 py-1.5 rounded-md border-2 border-border cursor-pointer font-semibold" disabled={add.isPending} onClick={submit}>
          {t('shifts.saveCta')}
        </button>
        <button type="button" className={LINK} onClick={() => { setAdding(false); setError(''); }}>
          {t('common.cancel')}
        </button>
      </div>
    </fieldset>
  );

  if (shifts.length === 0) {
    return (
      <div className={spacing} data-testid={`strike-shifts-${scope}`}>
        {!adding && (
          <button type="button" className={LINK} onClick={() => setAdding(true)}>
            {t('shifts.addLink')}
          </button>
        )}
        {form}
        {error && <p role="alert" className="text-danger-fg text-xs mt-2">{error}</p>}
      </div>
    );
  }

  return (
    <div className={spacing} data-testid={`strike-shifts-${scope}`}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>
          {t('shifts.summary', { count: shifts.length })}
          {mineCount > 0 && ` · ${t('shifts.summaryMine', { count: mineCount })}`}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="mark-lift bg-transparent border-none p-0 text-teal text-xs cursor-pointer inline-flex items-center gap-1"
        >
          {t(open ? 'shifts.hide' : 'shifts.show')}
          <Mark name={open ? 'chevronUp' : 'chevronDown'} className="h-3 w-auto" fill="var(--color-teal)" />
        </button>
      </div>
      {open && (
        <div id={listId}>
          <ul className="list-none p-0 mt-2 space-y-2">
            {shifts.map((s) => {
              const part = initiative && s.split ? splitPart(t, s.split, initiative.verificationMethod) : null;
              return (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <div className="[overflow-wrap:anywhere]">
                      {when(t, s.startsAt, s.endsAt)}
                      {s.note && (
                        <>
                          {' · '}
                          <OpenedText text={s.note} sealed={s.noteSealed === true} purpose="shift-note" place={shiftPlace(s.startsAt, s.endsAt)} links={false} channel={scope === 'verified' ? 'verified' : 'all'} />
                        </>
                      )}
                    </div>
                    <div className="text-muted text-xs">
                      {t('shifts.count', { count: s.count })}
                      {part && ` ${part}`}
                      {canRemove && (
                        <>
                          {' · '}
                          <button type="button" className={LINK} disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>
                            {t('shifts.removeCta')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {s.started ? (
                    <span className="text-muted text-xs shrink-0">{t('shifts.closed')}</span>
                  ) : (
                    <button
                      type="button"
                      aria-pressed={s.mine}
                      disabled={toggle.isPending || (windingDown && !s.mine)}
                      onClick={() => toggle.mutate({ id: s.id, on: !s.mine })}
                      className={`mark-lift text-xs px-2.5 py-1 rounded-md border cursor-pointer shrink-0 inline-flex items-center gap-1 disabled:opacity-50 ${
                        s.mine ? 'border-gold bg-gold/15 text-gold' : 'border-border text-text'
                      }`}
                    >
                      {s.mine && <Mark name="check" className="h-3.5 w-auto shrink-0" />}
                      {t(s.mine ? 'shifts.signedUp' : 'shifts.signUp')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-muted text-[11px] mt-2">{t('shifts.hint')}</p>
          {new Date(strikeStart).getTime() > Date.now() && <p className="text-muted text-[11px]">{t('shifts.commitNote')}</p>}
          {canAdd && !adding && (
            <button type="button" className={`${LINK} mt-1`} onClick={() => setAdding(true)}>
              {t('shifts.addCta')}
            </button>
          )}
        </div>
      )}
      {form}
      {error && <p role="alert" className="text-danger-fg text-xs mt-2">{error}</p>}
    </div>
  );
}
