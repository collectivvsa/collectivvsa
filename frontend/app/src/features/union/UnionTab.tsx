// The Union tab, for every member: the union drive and its pledge count, a reading library, and for the
// organizers a union directory and a printable handoff packet of group totals that names no member.
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { CountsClock } from '../../components/CountsClock';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { startUnionDrive, updateIndustry } from '../../api/initiatives';
import type { InitiativeSummary } from '../../api/types';
import { writeAndPrint } from '../../lib/printWindow';
import { UNION_FLOOR, committeeState } from '../committee/constants';
import { CommitteeProgress } from '../committee/CommitteeProgress';
import { confirmedPledges } from '../vouch/splitCount';
import { ClipboardCard } from '../committee/ClipboardCard';
import { EditEstimatedUnitSize } from '../organizer/EditEstimatedUnitSize';
import { INDUSTRIES } from './industries';
import { UNION_LOCATOR, unionsForIndustry, type UnionLink } from './directory';
import { buildHandoffPacketHtml } from './handoffPacket';
import { WORKSHEET_SECTIONS } from './handoffWorksheet';
import { UnionLearn } from './UnionLearn';
import { formatDate } from '../../i18n/dates';
import { PRINT_LOGO } from '../../themes/brand';

export function UnionTab({
  initiativeId,
  initiative,
  canEdit,
  pledgeControl,
}: {
  initiativeId: string;
  initiative: InitiativeSummary;
  canEdit: boolean;
  pledgeControl?: ReactNode;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const printLogo = PRINT_LOGO;
  const queryClient = useQueryClient();

  const { pledgeCount, estimatedUnitSize, industry } = initiative;
  const driveStarted = initiative.unionDriveStartedAt != null;
  const gauge = confirmedPledges(t, initiative);
  const countedPledges = gauge ? (gauge.confirmed ?? 0) : pledgeCount;
  const state = committeeState(countedPledges, estimatedUnitSize);
  const unlocked = state === 'past_floor' || state === 'ready';
  const stillNeeded = estimatedUnitSize ? Math.max(0, Math.ceil(UNION_FLOOR * estimatedUnitSize) - countedPledges) : 0;

  // Choosing an industry saves it on the group, which picks the example unions shown.
  const setIndustry = useMutation({
    mutationFn: (value: string | null) => updateIndustry(authFetch, initiativeId, value),
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, industry: result.industry } : old,
      );
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
    },
  });

  // Starts the drive, which the server announces in the feed. The pledge control is shown only once the
  // drive has started.
  const startDrive = useMutation({
    mutationFn: () => startUnionDrive(authFetch, initiativeId),
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, unionDriveStartedAt: result.unionDriveStartedAt } : old,
      );
      queryClient.invalidateQueries({ queryKey: ['posts', initiativeId] });
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
    },
  });

  // The packet's figures: the work domain, or for a group without one its title marked not verified, the
  // industry, how members were checked, how many joined and pledged, the share of the workforce, and the
  // start date.
  function packetHtml(): string {
    const pct = estimatedUnitSize && estimatedUnitSize > 0 ? Math.round((countedPledges / estimatedUnitSize) * 100) : null;
    const verifiedValue =
      initiative.verificationMethod === 'sso_google'
        ? t('union.packet.verifiedGoogle', { domain: initiative.domain })
        : initiative.verificationMethod === 'sso_microsoft'
          ? t('union.packet.verifiedMicrosoft', { domain: initiative.domain })
          : t('union.packet.verifiedEmail', { domain: initiative.domain });
    const members = initiative.split?.members;
    const inPerson = initiative.verificationMethod === 'in_person';
    const checkedRow = !members
      ? [{ label: t('union.packet.verified'), value: verifiedValue }]
      : members.confirmed === null
        ? []
        : [
            {
              label: t('union.packet.checkedLabel'),
              value: inPerson
                ? t('union.packet.verifiedInPerson', { count: members.confirmed })
                : t('union.packet.verifiedCodeOnly', { count: members.confirmed, methodLine: verifiedValue, rest: members.all - members.confirmed }),
            },
          ];
    const stats = [
      {
        label: t('union.packet.workplace'),
        value: inPerson ? t('union.packet.workplaceUnverified', { title: initiative.title }) : `@${initiative.domain}`,
      },
      { label: t('union.packet.industry'), value: industry ? t(`industry.${industry}`) : t('union.packet.industryUnset') },
      ...checkedRow,
      { label: members ? t('union.packet.joinedPeople') : t('union.packet.joined'), value: String(initiative.participantCount) },
      { label: t('union.packet.pledged'), value: String(pledgeCount) },
      ...(pct != null
        ? [
            {
              label: t('union.packet.showing'),
              value: members
                ? `${t('union.packet.showingValue', { pct, size: estimatedUnitSize })} ${t('union.packet.showingNote')}`
                : t('union.packet.showingValue', { pct, size: estimatedUnitSize }),
            },
          ]
        : []),
      { label: t('union.packet.since'), value: formatDate(initiative.createdAt) },
    ];
    const worksheet = {
      heading: t('union.packet.worksheet.heading'),
      intro: t('union.packet.worksheet.intro'),
      handlingNote: t('union.packet.worksheet.handlingNote'),
      sections: WORKSHEET_SECTIONS.map((s) => ({
        title: t(`union.packet.worksheet.${s.key}.title`),
        note: s.note ? t(`union.packet.worksheet.${s.key}.note`) : undefined,
        fields: s.fields.map((f) => ({ label: t(`union.packet.worksheet.${s.key}.${f.key}`), lines: f.lines })),
      })),
    };
    return buildHandoffPacketHtml({
      heading: t('union.packet.heading'),
      intro: initiative.split ? t('union.packet.introOpen') : t('union.packet.intro'),
      stats,
      privacyNote: t('union.packet.privacyNote'),
      generatedLine: t('union.packet.generatedLine', { date: formatDate(new Date()) }),
      logoSrc: printLogo ? new URL(printLogo, window.location.origin).href : null,
      appName: t('app.name'),
      worksheet,
    });
  }

  // The packet is built and printed on this device. The app neither sends nor keeps it.
  function printPacket() {
    const win = window.open('', '_blank', 'width=760,height=900');
    if (!win) {
      window.alert(t('union.packet.printBlocked'));
      return;
    }
    writeAndPrint(
      win,
      `<!doctype html><html><head><meta charset="utf-8"><title>${t('union.packet.docTitle')}</title>` +
        `<style>@page{margin:14mm;} body{margin:0;background:#fff;}</style></head><body>${packetHtml()}</body></html>`,
      t('common.closeAndBack'),
    );
  }

  const examples = unionsForIndustry(industry);

  return (
    <div className="flex flex-col gap-4">
      {driveStarted ? (
        <CommitteeProgress
          variant="full"
          pledgeCount={pledgeCount}
          estimatedUnitSize={estimatedUnitSize}
          confirmedOnly={gauge}
          clock={<CountsClock initiativeId={initiativeId} />}
        >
          {canEdit ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <EditEstimatedUnitSize initiativeId={initiativeId} estimatedUnitSize={estimatedUnitSize} />
                <p className="text-[13px]" role="status">
                  {t('union.drive.started', { date: formatDate(initiative.unionDriveStartedAt!) })}
                </p>
              </div>
              {pledgeControl}
            </div>
          ) : (
            pledgeControl
          )}
        </CommitteeProgress>
      ) : (
        <ClipboardCard
          heading={t('union.drive.heading')}
          header={
            <p className="text-muted text-xs">{canEdit ? t('union.drive.body') : t('union.drive.participantWaiting')}</p>
          }
        >
          {canEdit && (
            <div className="flex flex-col gap-3">
              <EditEstimatedUnitSize initiativeId={initiativeId} estimatedUnitSize={estimatedUnitSize} />
              <div>
                <Button onClick={() => startDrive.mutate()} disabled={startDrive.isPending || estimatedUnitSize == null}>
                  {startDrive.isPending ? t('union.drive.startCtaBusy') : t('union.drive.startCta')}
                </Button>
                <p className="text-muted text-[11px] mt-2 leading-snug">
                  {estimatedUnitSize == null ? t('union.drive.needSize') : t('union.drive.startHint')}
                </p>
              </div>
              {startDrive.isError && (
                <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 text-sm">
                  {t('union.drive.startError')}
                </div>
              )}
            </div>
          )}
        </ClipboardCard>
      )}

      <UnionLearn />

      {canEdit && (
        <div id="union-handoff">
        <Card>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
            <div>
              <h3 className="font-display text-base font-semibold mb-1">{t('union.handoffHeading')}</h3>
              <p className="text-muted text-xs mb-4">{t('union.handoffBody')}</p>
            </div>
            <NoteMark
              name="handshake"
              className="shrink-0"
              fill="var(--mark-neutral)"
              secondaryFill="var(--color-gold)"
              shadow="var(--mark-shadow)"
              {...cardMark('handshake')}
            />
          </div>

          <label className="block mb-4">
            <span className="font-body text-muted text-xs tracking-[0.4px] uppercase block mb-1.5">
              {t('union.industryLabel')}
            </span>
            <select
              value={industry ?? ''}
              onChange={(e) => setIndustry.mutate(e.target.value === '' ? null : e.target.value)}
              disabled={setIndustry.isPending}
              className="font-body bg-bg border border-border text-text w-full max-w-xs px-3 py-2 rounded-md text-sm outline-none focus:border-gold"
            >
              <option value="">{t('union.industryUnset')}</option>
              {INDUSTRIES.map((key) => (
                <option key={key} value={key}>
                  {t(`industry.${key}`)}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-4">
            <div>
              <p className="text-[13px] mb-2">{t('union.directoryIntro')}</p>
              <ul className="flex flex-col gap-1.5">
                <DirectoryLink link={UNION_LOCATOR} primary />
                {examples.map((u) => (
                  <DirectoryLink key={u.url} link={u} />
                ))}
              </ul>
              <p className="text-muted text-[11px] mt-2 leading-snug">{t('union.directoryDisclaimer')}</p>
            </div>
            {unlocked ? (
              <div>
                <Button onClick={printPacket}>
                  <Mark
                    name="printer"
                    className="h-7 w-auto"
                    ink="var(--color-on-gold)"
                    shadow="var(--color-on-gold)"
                  />{' '}
                  {t('union.packet.cta')}
                </Button>
                <p className="text-muted text-[11px] mt-2 leading-snug">{t('union.packet.hint')}</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm flex items-start gap-2">
                  <Mark name="lock" className="h-6 w-auto shrink-0 mt-0.5" />
                  <span>
                    {estimatedUnitSize && estimatedUnitSize > 0
                      ? t('union.lockedMeasured', {
                          needed: stillNeeded,
                        })
                      : t('union.lockedUnmeasured')}
                  </span>
                </div>
                <PacketPreview html={packetHtml} />
              </div>
            )}
          </div>
        </Card>
        </div>
      )}
    </div>
  );
}

// Below the pledge floor the organizers can read the packet in a frame that runs no scripts, with no print
// control.
function PacketPreview({ html }: { html: () => string }) {
  const { t } = useTranslation();
  const [doc, setDoc] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const open = doc !== null;

  function toggle() {
    setDoc(open ? null : `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff;">${html()}</body></html>`);
  }

  function fit() {
    const body = frame.current?.contentDocument?.body;
    if (body && frame.current) frame.current.style.height = `${body.scrollHeight}px`;
  }

  return (
    <div className="print:hidden">
      <Button variant="secondary" onClick={toggle} aria-expanded={open}>
        {open ? t('union.packet.previewHide') : t('union.packet.previewCta')}
      </Button>
      {open && (
        <div className="mt-3">
          <p className="text-muted text-[11px] mb-2 leading-snug">{t('union.packet.previewNote')}</p>
          <iframe
            ref={frame}
            title={t('union.packet.docTitle')}
            sandbox="allow-same-origin"
            srcDoc={doc}
            onLoad={fit}
            className="w-full h-[480px] bg-white border border-border rounded-md"
            data-testid="packet-preview"
          />
        </div>
      )}
    </div>
  );
}

function DirectoryLink({ link, primary }: { link: UnionLink; primary?: boolean }) {
  return (
    <li>
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`mark-lift inline-flex items-center gap-1 text-sm hover:underline ${primary ? 'text-gold font-medium' : 'text-teal'}`}
      >
        {link.name}
        <Mark
          name="share"
          className="h-4 w-auto shrink-0"
          fill={primary ? 'var(--color-gold)' : 'var(--color-teal)'}
        />
      </a>
    </li>
  );
}
