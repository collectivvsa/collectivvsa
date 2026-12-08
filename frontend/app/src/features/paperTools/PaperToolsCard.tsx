// The organizers' paper tools: five sheets, among them a wall chart, a sign-on sheet and a workplace map,
// to print or save as Word and fill in by hand. Nothing written on them reaches the app.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { writeAndPrint } from '../../lib/printWindow';
import {
  buildConversationNotesHtml,
  buildIncidentNotesHtml,
  buildSignOnHtml,
  buildWallChartHtml,
  buildWorkplaceMapHtml,
  isLandscape,
} from './paperSheets';
import type { PaperSheetCopy } from './paperDocx';

type Sheet = PaperSheetCopy['kind'];
const SHEETS: Sheet[] = ['chart', 'signOn', 'notes', 'incident', 'map'];

export function PaperToolsCard() {
  const { t } = useTranslation();
  const idBase = useId();

  function copyOf(sheet: Sheet): PaperSheetCopy {
    const handlingNote = t('paperTools.handlingNote');
    const typedNote = t('paperTools.typedNote');
    if (sheet === 'chart') {
      return {
        kind: 'chart',
        title: t('paperTools.chart.title'),
        intro: t('paperTools.chart.intro'),
        columns: t('paperTools.chart.columns', { returnObjects: true }) as string[],
        handlingNote,
        typedNote,
      };
    }
    if (sheet === 'signOn') {
      return {
        kind: 'signOn',
        title: t('paperTools.signOn.title'),
        statementLabel: t('paperTools.signOn.statement'),
        columns: t('paperTools.signOn.columns', { returnObjects: true }) as string[],
        note: t('paperTools.signOn.note'),
        handlingNote,
        typedNote,
      };
    }
    if (sheet === 'map') {
      return {
        kind: 'map',
        title: t('paperTools.map.title'),
        boxLabel: t('paperTools.map.boxLabel'),
        lines: t('paperTools.map.lines', { returnObjects: true }) as string[],
        source: t('paperTools.map.source'),
        handlingNote,
        typedNote,
      };
    }
    if (sheet === 'incident') {
      return {
        kind: 'incident',
        title: t('paperTools.incident.title'),
        fields: t('paperTools.incident.fields', { returnObjects: true }) as string[],
        source: t('paperTools.incident.source'),
        handlingNote,
        typedNote,
      };
    }
    return {
      kind: 'notes',
      title: t('paperTools.notes.title'),
      fields: t('paperTools.notes.fields', { returnObjects: true }) as string[],
      source: t('paperTools.notes.source'),
      handlingNote,
      typedNote,
    };
  }

  // Printing builds the sheet in a new window on this device.
  function print(sheet: Sheet) {
    const copy = copyOf(sheet);
    const html =
      copy.kind === 'chart'
        ? buildWallChartHtml(copy)
        : copy.kind === 'signOn'
          ? buildSignOnHtml(copy)
          : copy.kind === 'notes'
            ? buildConversationNotesHtml(copy)
            : copy.kind === 'incident'
              ? buildIncidentNotesHtml(copy)
              : buildWorkplaceMapHtml(copy);
    const page = isLandscape(sheet) ? '@page{size:landscape;margin:12mm;}' : '@page{margin:14mm;}';
    const win = window.open('', '_blank', 'width=900,height=900');
    if (!win) {
      window.alert(t('paperTools.printBlocked'));
      return;
    }
    writeAndPrint(
      win,
      `<!doctype html><html><head><meta charset="utf-8"><title>${copy.title}</title>` +
        `<style>${page} body{margin:0;background:#fff;}</style></head><body>${html}</body></html>`,
      t('common.closeAndBack'),
    );
  }

  // Saving as Word builds the file on this device and downloads it.
  function saveWord(sheet: Sheet) {
    const copy = copyOf(sheet);
    void import('./paperDocx').then((m) => m.downloadPaperDocx(copy));
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-4">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('paperTools.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('paperTools.body')}</p>
        </div>
        <NoteMark
          name="printer"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-surface)"
          shadow="var(--mark-shadow)"
          {...cardMark('printer')}
        />
      </div>
      <div className="flex flex-col gap-3">
        {SHEETS.map((sheet) => (
          <div
            key={sheet}
            role="group"
            aria-labelledby={`${idBase}-${sheet}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-2"
            data-testid={`paper-sheet-${sheet}`}
          >
            <span id={`${idBase}-${sheet}`} className="text-sm font-medium min-w-[9rem] flex-1">
              {t(`paperTools.${sheet}.title`)}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => print(sheet)}>
                {t('paperTools.printCta')}
              </Button>
              <Button variant="secondary" onClick={() => saveWord(sheet)}>
                {t('paperTools.wordCta')}
              </Button>
            </div>
          </div>
        ))}
      </div>
      <p className="text-muted text-xs leading-snug mt-3">{t('paperTools.typedNote')}</p>
    </Card>
  );
}
