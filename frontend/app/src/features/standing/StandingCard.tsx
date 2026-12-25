// Where we stand: numbers this reader is already shown elsewhere, in one card, each against the estimated
// workforce with a line at half. It reads the same queries as those cards and shows nothing new.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { Card } from '../../components/ui';
import { NoteMark, type NoteMarkName } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { joinedWords } from '../../components/JoinedCount';
import { CountsClock } from '../../components/CountsClock';
import { getParticipation } from '../../api/initiatives';
import { areasQuery, ladderQuery } from '../../api/noShortcuts';
import type { InitiativeSummary, ParticipationEntry } from '../../api/types';
import { formatDate } from '../../i18n/dates';
import { confirmedPledges } from '../vouch/splitCount';
import { countedPledges } from '../committee/CommitteeProgress';
import { mercuryTone, ThermometerTube, useMeasuredWidth, useMeterTicks } from '../committee/PledgeMeter';

const HALF = 50;

function StandingMeter({ value, max, valueText, halfLabel }: { value: number; max: number; valueText: string; halfLabel?: string }) {
  const [hostRef, vbW] = useMeasuredWidth();
  const { tickLeft } = useMeterTicks();
  const raw = max > 0 ? (value / max) * 100 : 0;
  return (
    <div
      ref={hostRef}
      className="mt-1"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
    >
      <ThermometerTube vbW={vbW} raw={raw} majors={[HALF]} tone={mercuryTone} />
      {halfLabel && (
        <div className="relative mt-1 h-4" aria-hidden="true" data-testid="standing-half">
          <span className="absolute -translate-x-1/2 whitespace-nowrap text-[10px] text-muted" style={{ left: tickLeft(HALF, vbW) }}>
            {halfLabel}
          </span>
        </div>
      )}
    </div>
  );
}

const ROW_MARKS: Record<string, { name: NoteMarkName; fill: string; secondaryFill?: string }> = {
  joined: { name: 'groupHat', fill: 'var(--mark-neutral)', secondaryFill: 'var(--color-gold)' },
  stepped: { name: 'ladder', fill: 'var(--mark-neutral)', secondaryFill: 'var(--color-gold)' },
  pledges: { name: 'fist', fill: 'var(--color-gold)' },
  test: { name: 'tally', fill: 'var(--mark-neutral)', secondaryFill: 'var(--color-gold)' },
  areas: { name: 'grid', fill: 'var(--mark-neutral)', secondaryFill: 'var(--color-gold)' },
  conversations: { name: 'bubble', fill: 'var(--mark-neutral)', secondaryFill: 'var(--color-gold)' },
};

interface Row {
  key: keyof typeof ROW_MARKS;
  text: string;
  notes?: string[];
  meter?: number;
}

// The latest completed structure test of the whole group. Verified-only and cancelled ones are left out.
export function lastTest(entries: ParticipationEntry[]): ParticipationEntry | null {
  let latest: ParticipationEntry | null = null;
  for (const e of entries) {
    if (e.kind !== 'test' || e.outcome !== 'completed' || e.verifiedOnly) continue;
    if (!latest || e.endedAt > latest.endedAt) latest = e;
  }
  return latest;
}

export function StandingCard({
  initiativeId,
  initiative,
}: {
  initiativeId: string;
  initiative: Pick<
    InitiativeSummary,
    'participantCount' | 'pledgeCount' | 'unionDriveStartedAt' | 'hasExistingUnion' | 'split' | 'verificationMethod' | 'estimatedUnitSize'
  >;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const ladder = useQuery(ladderQuery(authFetch, initiativeId));
  const participation = useQuery({ queryKey: ['participation', initiativeId], queryFn: () => getParticipation(authFetch, initiativeId) });
  const areas = useQuery(areasQuery(authFetch, initiativeId));
  const size = initiative.estimatedUnitSize && initiative.estimatedUnitSize > 0 ? initiative.estimatedUnitSize : null;

  const rows: Row[] = [];

  const open = initiative.split ? { method: initiative.verificationMethod, split: initiative.split.members } : undefined;
  const joined = joinedWords(t, initiative.participantCount, size, open);
  rows.push({ key: 'joined', text: joined.count, notes: joined.part ? [joined.part] : undefined, meter: initiative.participantCount });

  if (ladder.data) {
    const [, l1, l2, l3] = ladder.data.totals;
    const stepped = l1 + l2 + l3;
    rows.push({
      key: 'stepped',
      text: size ? t('standing.steppedForward', { count: stepped, size }) : t('standing.steppedForwardPlain', { count: stepped }),
      notes: stepped > 0 ? [t('standing.readyPublic', { count: l3 })] : undefined,
      meter: stepped,
    });
  }

  if (initiative.unionDriveStartedAt && !initiative.hasExistingUnion) {
    const confirmedOnly = confirmedPledges(t, initiative);
    const pledges = countedPledges(initiative.pledgeCount, confirmedOnly);
    const text = pledges.withheld
      ? confirmedOnly!.note
      : size
        ? t('committee.progressLabel', { count: pledges.value, size })
        : confirmedOnly
          ? confirmedOnly.note
          : t('committee.unmeasured', { count: pledges.value });
    const noteShown = confirmedOnly && text !== confirmedOnly.note ? [confirmedOnly.note] : undefined;
    rows.push({ key: 'pledges', text, notes: noteShown, meter: pledges.value });
  }

  const test = participation.data?.lastTest !== undefined ? participation.data.lastTest : lastTest(participation.data?.entries ?? []);
  if (test) {
    const date = formatDate(new Date(test.endedAt));
    rows.push({
      key: 'test',
      text: size ? t('participation.rowTest', { date, count: test.count, size }) : t('participation.rowTestPlain', { date, count: test.count }),
      meter: test.count,
    });
  }

  if (areas.data && areas.data.areas.length > 0) {
    const reached = areas.data.coverage.filter((c) => c.count !== null).length;
    rows.push({ key: 'areas', text: t('standing.areas', { count: reached, total: areas.data.areas.length }) });
  }

  if (participation.data) {
    rows.push({ key: 'conversations', text: t('conversations.thisWeek', { count: participation.data.conversationsThisWeek ?? 0 }) });
  }

  const metered = size ? rows.filter((r) => r.meter !== undefined) : [];
  const lastMetered = metered[metered.length - 1];

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="font-display text-base font-semibold">{t('standing.heading')}</h3>
            <CountsClock initiativeId={initiativeId} />
          </div>
          <p className="text-muted text-xs leading-snug">{t('standing.intro')}</p>
          {!size && <p className="text-muted text-xs leading-snug mt-1">{t('committee.sizePrompt')}</p>}
        </div>
        <NoteMark
          name="thermometer"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-red)"
          shadow="var(--mark-shadow)"
          {...cardMark('thermometer')}
        />
      </div>
      <ul className="flex flex-col gap-3" data-testid="standing-rows">
        {rows.map((r) => (
          <StandingRow key={r.key} rowKey={r.key}>
            <p className="text-sm">{r.text}</p>
            {r.notes?.map((n) => (
              <p key={n} className="text-muted text-xs mt-0.5">
                {n}
              </p>
            ))}
            {size && r.meter !== undefined && (
              <StandingMeter value={r.meter} max={size} valueText={r.text} halfLabel={r === lastMetered ? t('standing.half') : undefined} />
            )}
          </StandingRow>
        ))}
      </ul>
    </Card>
  );
}

function StandingRow({ rowKey, children }: { rowKey: keyof typeof ROW_MARKS; children: ReactNode }) {
  const m = ROW_MARKS[rowKey]!;
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-x-3" data-standing-row={rowKey}>
      <NoteMark name={m.name} fill={m.fill} secondaryFill={m.secondaryFill} shadow="var(--mark-shadow)" size={28} className="shrink-0" />
      <div className="min-w-0">{children}</div>
    </li>
  );
}
