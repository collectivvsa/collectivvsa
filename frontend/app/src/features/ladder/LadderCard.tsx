// Stepping forward: each member chooses how known they are willing to be, and everyone sees the totals per
// level. Level 1 shows them to the organizers only, levels 2 and 3 to the whole group. The organizer sees
// the totals only.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { CountsClock } from '../../components/CountsClock';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { ladderQuery, setLadderLevel, type LadderLevel } from '../../api/noShortcuts';
import { formatNumber } from '../../i18n/dates';
import { useWorkforceSize } from '../workforce/useWorkforceSize';

const LEVELS: LadderLevel[] = [0, 1, 2, 3];

export function LadderCard({ initiativeId, chooser }: { initiativeId: string; chooser: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const size = useWorkforceSize(initiativeId);
  const groupName = useId();
  const confirmId = useId();
  const query = useQuery(ladderQuery(authFetch, initiativeId));
  const [selected, setSelected] = useState<LadderLevel | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  // Saving sends the chosen level. Choosing level 2 or 3 needs the ticked confirmation, which goes with
  // the request.
  const save = useMutation({
    mutationFn: (level: LadderLevel) => setLadderLevel(authFetch, initiativeId, level, level >= 2 && confirmed),
    onSuccess: () => {
      setSelected(null);
      setConfirmed(false);
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ['ladder', initiativeId] });
    },
    onError: (err) => setError(describeError(t, err, 'organizerFeed.errorGeneric')),
  });

  const view = query.data;
  const mine = view?.mine ?? 0;
  const level = selected ?? mine;
  const raisingToNamed = level >= 2 && level !== mine;

  function choose(next: LadderLevel) {
    setSelected(next);
    setError('');
    setSaved(false);
  }

  function submit() {
    if (level >= 2 && !confirmed) {
      setError(t('ladder.errorConfirm'));
      return;
    }
    setError('');
    save.mutate(level);
  }

  function total(n: number): string {
    return size ? t('ladder.total', { count: n, size }) : formatNumber(n);
  }

  return (
    <Card data-tutorial="ladder">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="font-display text-base font-semibold">{t('ladder.heading')}</h3>
            <CountsClock initiativeId={initiativeId} extraLines={[t('ladder.timing')]} />
          </div>
          <p className="text-muted text-xs leading-snug">{t('ladder.intro')}</p>
        </div>
        <NoteMark
          name="ladder"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('ladder')}
        />
      </div>

      {view && !chooser && (
        <ul className="flex flex-col gap-1.5 text-sm" data-testid="ladder-totals">
          {LEVELS.map((n) => (
            <li key={n} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">{t(`ladder.level${n}`)}</span>
              <span className="text-muted text-xs tabular-nums">{total(view.totals[n])}</span>
            </li>
          ))}
        </ul>
      )}

      {view && chooser && (
        <>
          <fieldset className="flex flex-col gap-2.5 mb-3">
            <legend className="sr-only">{t('ladder.heading')}</legend>
            {LEVELS.map((n) => (
              <label key={n} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={groupName}
                  className="mt-1 shrink-0"
                  checked={level === n}
                  onChange={() => choose(n)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-semibold">{t(`ladder.level${n}`)}</span>
                    <span className="text-muted text-xs tabular-nums">{total(view.totals[n])}</span>
                  </span>
                  <span className="block text-muted text-xs leading-snug">{t(`ladder.level${n}Hint`)}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {raisingToNamed && (
            <label className="flex items-start gap-2 text-[13px] mb-3">
              <input
                id={confirmId}
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={confirmed}
                onChange={(e) => {
                  setConfirmed(e.target.checked);
                  setError('');
                }}
              />
              <span className="min-w-0">{t('ladder.confirm')}</span>
            </label>
          )}

          {error && (
            <p role="alert" className="text-danger-fg text-xs mb-2">
              {error}
            </p>
          )}
          <div className="flex items-center gap-3">
            <Button onClick={submit} disabled={save.isPending || level === mine}>
              {t('ladder.saveCta')}
            </Button>
            {saved && (
              <span role="status" className="text-xs text-muted">
                {t('ladder.saved')}
              </span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
