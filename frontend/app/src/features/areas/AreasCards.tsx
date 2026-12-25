// Areas and coverage: the organizers name up to twenty departments, shifts or sites, each member may
// choose one or none, and everyone sees each area's total, never who. A total under five shows as fewer
// than five.
import { useId, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { CountsClock } from '../../components/CountsClock';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import { TEXT_LIMITS } from '../feed/sealedComposer';
import { areasQuery, chooseMyArea, saveAreas, type Area, type AreasView, type CoverageBuildingKind } from '../../api/noShortcuts';
import { formatNumber } from '../../i18n/dates';
import { useNarrowScreen } from '../data/shelfGrid';
import { CoverageBuilding, PaneSwatch, type CoverageFloor } from './CoverageBuilding';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { areaName, areaNamesBody, areasReadyToEdit, areasShown } from './sealedAreas';
import { NotSealedLine, plainFieldWhereNoneShould, useGroupKeys } from '../e2ee/PostSealNote';

export const MAX_AREAS = 20;
export const MAX_AREA_NAME = TEXT_LIMITS.area;
const MAX_ESTIMATE = 100000;
const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)_4.5rem_auto] sm:grid-cols-[minmax(0,1fr)_6.5rem_auto] gap-2';

const areasKey = (initiativeId: string) => ['areas', initiativeId];

function AreasMark() {
  return (
    <NoteMark
      name="grid"
      className="shrink-0"
      fill="var(--mark-neutral)"
      secondaryFill="var(--color-gold)"
      shadow="var(--mark-shadow)"
      {...cardMark('grid')}
    />
  );
}

interface Row {
  key: string;
  id?: string;
  name: string;
  estimate: string;
  keepSealed?: string;
}

let rowSeq = 0;
function toRow(a: Area): Row {
  const name = areaName(a);
  return {
    key: a.id,
    id: a.id,
    name: name.state === 'open' ? name.text : '',
    estimate: a.estimate != null ? String(a.estimate) : '',
    ...(a.nameSealed && name.state !== 'open' ? { keepSealed: a.name } : {}),
  };
}
const estimateValid = (s: string) => s.trim() === '' || (/^\d+$/.test(s.trim()) && Number(s) >= 1 && Number(s) <= MAX_ESTIMATE);

// The organizers' editor. Saving replaces the whole list: every typed name is sealed in the browser with
// the group key, and a name this device could not open goes back as stored. The editor shows only once no
// name is still opening or waiting for a key.
export function AreasCard({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const idBase = useId();
  useOpenedTexts();
  const query = useQuery(areasQuery(authFetch, initiativeId));
  const readiness = areasReadyToEdit(query.data?.areas ?? []);
  const [draft, setDraft] = useState<Row[] | null>(null);
  const [buildingDraft, setBuildingDraft] = useState<CoverageBuildingKind | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const rows = draft ?? (query.data?.areas ?? []).map(toRow);
  const building = buildingDraft ?? query.data?.building ?? 'factory';

  const save = useMutation({
    mutationFn: async (list: Row[]) => {
      return saveAreas(
        authFetch,
        initiativeId,
        await areaNamesBody(
          initiativeId,
          list.map((r) => ({
            id: r.id,
            name: r.name,
            estimate: r.estimate.trim() === '' ? null : Number(r.estimate),
            keepSealed: r.keepSealed,
          })),
        ),
        building,
      );
    },
    onSuccess: () => {
      setDraft(null);
      setBuildingDraft(null);
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: areasKey(initiativeId) });
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: areasKey(initiativeId) });
      setError(sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric'));
    },
  });

  function edit(next: Row[]) {
    setDraft(next);
    setError('');
    setSaved(false);
  }

  function pickBuilding(next: CoverageBuildingKind) {
    setBuildingDraft(next);
    setError('');
    setSaved(false);
  }

  function submit() {
    const list = rows.filter((r) => r.name.trim() !== '' || r.keepSealed !== undefined);
    if (list.some((r) => !estimateValid(r.estimate))) {
      setError(t('committee.sizeErrorInvalid'));
      return;
    }
    setError('');
    save.mutate(list);
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('areas.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('areas.body')}</p>
        </div>
        <AreasMark />
      </div>
      {query.data && readiness === 'locked' && (
        <p role="status" className="text-muted text-xs">
          {t('inviteWords.lockedMessage')}
        </p>
      )}
      {query.data && readiness === 'ready' && (
        <>
          {rows.length > 0 && (
            <div aria-hidden className={`${ROW_GRID} text-muted text-[11px] mb-0.5`}>
              <span>{t('areas.nameLabel')}</span>
              <span>{t('areas.sizeLabel')}</span>
            </div>
          )}
          <ul className="flex flex-col gap-2 mb-3" data-testid="areas-rows">
            {rows.map((r, i) => (
              <li key={r.key} className={`${ROW_GRID} items-center`}>
                <TextInput
                  id={`${idBase}-name-${i}`}
                  aria-label={t('areas.nameLabel')}
                  maxLength={MAX_AREA_NAME}
                  value={r.name}
                  placeholder={r.keepSealed !== undefined ? t('feed.sealedUnreadable') : undefined}
                  onChange={(e) => edit(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                />
                <TextInput
                  id={`${idBase}-size-${i}`}
                  aria-label={t('areas.sizeLabel')}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_ESTIMATE}
                  value={r.estimate}
                  aria-invalid={!estimateValid(r.estimate) || undefined}
                  onChange={(e) => edit(rows.map((x, j) => (j === i ? { ...x, estimate: e.target.value } : x)))}
                />
                <button
                  type="button"
                  className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer"
                  onClick={() => edit(rows.filter((_, j) => j !== i))}
                >
                  {t('areas.removeCta')}
                </button>
              </li>
            ))}
          </ul>
          <AreasSealLines areas={query.data.areas} />
          <div className="flex flex-wrap items-center gap-3 mb-1">
            <Button
              variant="ghost"
              disabled={rows.length >= MAX_AREAS}
              onClick={() => edit([...rows, { key: `new-${++rowSeq}`, name: '', estimate: '' }])}
            >
              {t('areas.addCta')}
            </Button>
            <span className="text-muted text-[11px]">{t('areas.limit')}</span>
          </div>
          <fieldset className="mt-3 mb-1" aria-describedby={`${idBase}-building-hint`}>
            <legend className="text-muted text-[11px]">{t('areas.buildingLabel')}</legend>
            <p id={`${idBase}-building-hint`} className="text-muted text-xs leading-snug mb-1">
              {t('areas.buildingHint')}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {(['factory', 'office'] as const).map((kind) => (
                <label key={kind} htmlFor={`${idBase}-building-${kind}`} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    id={`${idBase}-building-${kind}`}
                    type="radio"
                    name={`${idBase}-building`}
                    checked={building === kind}
                    onChange={() => pickBuilding(kind)}
                    className="accent-gold"
                  />
                  {kind === 'factory' ? t('areas.buildingFactory') : t('areas.buildingOffice')}
                </label>
              ))}
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="text-danger-fg text-xs my-2">
              {error}
            </p>
          )}
          <div className="flex items-center gap-3 mt-3">
            <Button onClick={submit} disabled={save.isPending || (draft === null && buildingDraft === null)}>
              {t('areas.saveCta')}
            </Button>
            {saved && (
              <span role="status" className="text-xs text-muted">
                {t('areas.saved')}
              </span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function floorsOf(view: AreasView, t: TFunction): CoverageFloor[] {
  return view.areas.map((a) => {
    const n = view.coverage.find((c) => c.areaId === a.id)?.count ?? null;
    const count = n === null ? t('coverage.fewer') : formatNumber(n);
    let countLine = count;
    let share: number | null = null;
    if (a.estimate != null) {
      share = n === null ? 0 : n / a.estimate;
      countLine =
        n === null
          ? t('coverage.countOfNoShare', { count, size: formatNumber(a.estimate) })
          : t('coverage.countOf', { count, size: formatNumber(a.estimate), percent: formatNumber(share, { style: 'percent', maximumFractionDigits: 0 }) });
    }
    return { id: a.id, name: a.name, countLine, share, mine: view.mine === a.id };
  });
}

function AreasSealLines({ areas }: { areas: readonly Area[] }) {
  const { t } = useTranslation();
  useGroupKeys();
  useOpenedTexts();
  const history = areas.some((a) => {
    const name = areaName(a);
    return name.state === 'open' && name.history === true;
  });
  return (
    <>
      {history && <p className="text-muted text-[12px] mt-1" data-testid="areas-history-sealed">{t('feed.historySealed')}</p>}
      {areas.some((a) => plainFieldWhereNoneShould(a.name, a.nameSealed === true)) && <NotSealedLine testId="areas-not-sealed" />}
    </>
  );
}

// Everyone's view: each area's total and the reader's own choice, which is sent when changed. The
// organizers alone are also told which areas none of them chose.
export function CoverageCard({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const selectId = useId();
  const headingId = useId();
  const narrow = useNarrowScreen();
  useOpenedTexts();
  useGroupKeys();
  const query = useQuery(areasQuery(authFetch, initiativeId));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const choose = useMutation({
    mutationFn: (areaId: string | null) => chooseMyArea(authFetch, initiativeId, areaId),
    onSuccess: () => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: areasKey(initiativeId) });
    },
    onError: (err) => setError(describeError(t, err, 'organizerFeed.errorGeneric')),
  });

  const view = query.data ? { ...query.data, areas: areasShown(query.data.areas, t) } : undefined;
  if (!view || view.areas.length === 0) return null;
  const floors = floorsOf(view, t);
  const unchosen = view.unchosen !== null ? t('coverage.unchosen', { count: formatNumber(view.unchosen) }) : null;
  const teamless = view.teamless;
  const teamlessNames = teamless ? view.areas.filter((a) => teamless.includes(a.id)).map((a) => a.name) : [];

  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="font-display text-base font-semibold mb-1">
        {t('coverage.heading')}
      </h3>
      <p className="text-muted text-xs leading-snug mb-3">{t(teamless ? 'coverage.introTeam' : 'coverage.intro')}</p>
      <CoverageBuilding floors={floors} kind={view.building ?? 'factory'} unchosen={unchosen} wide={!narrow} />
      <AreasSealLines areas={query.data!.areas} />
      <ul className="sr-only" data-testid="coverage-rows">
        {view.areas.map((a, i) => (
          <li key={a.id}>
            {t('coverage.row', { area: a.name, count: floors[i]!.countLine })}
            {floors[i]!.mine && ` (${t('coverage.mine')})`}
          </li>
        ))}
        {unchosen && <li>{unchosen}</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3">
        <div className="contents text-muted text-[11px] leading-snug" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <PaneSwatch state="lit" seed={11} />
            {t('coverage.keyLit')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <PaneSwatch state="dark" seed={12} />
            {t('coverage.keyDark')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <PaneSwatch state="glass" seed={13} />
            {t('coverage.keyGlass')}
          </span>
        </div>
        <CountsClock initiativeId={initiativeId} />
      </div>
      {teamless && (
        <p className="text-xs leading-snug mt-2 font-semibold" data-testid="coverage-teamless">
          {teamlessNames.length > 0 ? t('coverage.teamless', { areas: teamlessNames.join(', ') }) : t('coverage.teamlessNone')}
        </p>
      )}
      <label htmlFor={selectId} className="text-muted text-[11px] block mb-0.5 mt-3">
        {t('coverage.mine')}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <select
          id={selectId}
          className="rounded-md border-2 border-border bg-surface px-2 py-1.5 text-sm max-w-full"
          value={view.mine ?? ''}
          disabled={choose.isPending}
          onChange={(e) => {
            setError('');
            setSaved(false);
            choose.mutate(e.target.value === '' ? null : e.target.value);
          }}
        >
          <option value="">{t('coverage.mineNone')}</option>
          {view.areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {saved && (
          <span role="status" className="text-xs text-muted">
            {t('coverage.savedDelay')}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-2">
          {error}
        </p>
      )}
    </section>
  );
}
