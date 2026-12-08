// Builds the paper sheets as Word files on this device, to type into or to stretch before printing.
// Nothing is sent.
import {
  BorderStyle,
  Document as DocxDocument,
  HeightRule,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  columnShares,
  INCIDENT_LINES,
  isLandscape,
  MAP_BOX_HEIGHT,
  NOTES_CARDS_PER_PAGE,
  SIGN_ON_ROWS,
  WALL_CHART_ROWS,
  WALL_CHART_WEIGHTS,
} from './paperSheets';

export type PaperSheetCopy =
  | { kind: 'chart'; title: string; intro: string; columns: string[]; handlingNote: string; typedNote: string }
  | { kind: 'signOn'; title: string; statementLabel: string; columns: string[]; note: string; handlingNote: string; typedNote: string }
  | { kind: 'notes'; title: string; fields: string[]; source: string; handlingNote: string; typedNote: string }
  | { kind: 'incident'; title: string; fields: string[]; source: string; handlingNote: string; typedNote: string }
  | { kind: 'map'; title: string; boxLabel: string; lines: string[]; source: string; handlingNote: string; typedNote: string };

const px = (n: number) => n * 15;
const mm = (n: number) => Math.round(n * 56.7);

const LETTER = { width: 12240, height: 15840 };

const INK = '111111';
const MUTED = '444444';
const LABEL = '333333';
const RULE = '888888';
const LINE = 'AAAAAA';
const HEAD_FILL = 'F2F2F2';

const STYLES = {
  default: {
    document: {
      run: { font: 'Arial', size: 20, color: INK },
      paragraph: { spacing: { before: 0, after: 0 } },
    },
  },
} as const;

const BORDER = { style: BorderStyle.SINGLE, size: 6, color: RULE } as const;
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' } as const;
const GRID = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER, insideHorizontal: BORDER, insideVertical: BORDER };
const BOX = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER, insideHorizontal: NONE, insideVertical: NONE };

function title(text: string): Paragraph {
  return new Paragraph({ spacing: { after: px(6) }, children: [new TextRun({ text, bold: true, size: 30 })] });
}

function note(text: string, before = 0): Paragraph {
  return new Paragraph({ spacing: { before, after: px(10) }, children: [new TextRun({ text, size: 17, color: MUTED })] });
}

const spacer = () => new Paragraph({ children: [] });

function box(width: number, minHeight: number, margins: { x: number; y: number }, children: Paragraph[], keepTogether = false): Table {
  return new Table({
    width: { size: width, type: WidthType.DXA },
    columnWidths: [width],
    layout: TableLayoutType.FIXED,
    borders: BOX,
    rows: [
      new TableRow({
        cantSplit: keepTogether,
        height: { value: minHeight, rule: HeightRule.ATLEAST },
        children: [
          new TableCell({
            width: { size: width, type: WidthType.DXA },
            margins: { top: margins.y, bottom: margins.y, left: margins.x, right: margins.x },
            children,
          }),
        ],
      }),
    ],
  });
}

function blankTable(columns: string[], rows: number, rowHeight: number, width: number, weights?: readonly number[]): Table {
  const cols = columnShares(columns.length, weights).map((s) => Math.floor(width * s));
  const margins = { top: px(4), bottom: px(4), left: px(6), right: px(6) };
  const cell = (i: number, children: Paragraph[], header: boolean) =>
    new TableCell({
      width: { size: cols[i]!, type: WidthType.DXA },
      margins,
      ...(header ? { shading: { type: ShadingType.CLEAR, fill: HEAD_FILL, color: 'auto' } } : {}),
      children,
    });
  return new Table({
    width: { size: cols.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: cols,
    layout: TableLayoutType.FIXED,
    borders: GRID,
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: columns.map((c, i) => cell(i, [new Paragraph({ children: [new TextRun({ text: c, bold: true, size: 17 })] })], true)),
      }),
      ...Array.from(
        { length: rows },
        () =>
          new TableRow({
            cantSplit: true,
            height: { value: rowHeight, rule: HeightRule.ATLEAST },
            children: columns.map((_, i) => cell(i, [new Paragraph({ children: [] })], false)),
          }),
      ),
    ],
  });
}

function chartBody(s: Extract<PaperSheetCopy, { kind: 'chart' }>, width: number) {
  return [
    title(s.title),
    note(s.intro),
    blankTable(s.columns, WALL_CHART_ROWS, px(26), width, WALL_CHART_WEIGHTS),
    note(s.handlingNote, px(10)),
    note(s.typedNote),
  ];
}

function ruledField(label: string, lines: number): Paragraph[] {
  return [
    new Paragraph({ spacing: { before: px(8) }, children: [new TextRun({ text: label, size: 17, color: LABEL })] }),
    ...Array.from(
      { length: lines },
      () => new Paragraph({ spacing: { before: px(10) }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: LINE } }, children: [] }),
    ),
  ];
}

function incidentBody(s: Extract<PaperSheetCopy, { kind: 'incident' }>) {
  return [
    title(s.title),
    ...s.fields.flatMap((f, i) => ruledField(f, INCIDENT_LINES[i] ?? 1)),
    note(s.source, px(12)),
    note(s.handlingNote),
    note(s.typedNote),
  ];
}

function mapBody(s: Extract<PaperSheetCopy, { kind: 'map' }>, width: number) {
  return [
    title(s.title),
    new Paragraph({ spacing: { before: px(4), after: px(4) }, children: [new TextRun({ text: s.boxLabel, bold: true, size: 18 })] }),
    box(width, px(MAP_BOX_HEIGHT), { x: px(6), y: px(4) }, [new Paragraph({ children: [] })]),
    ...s.lines.flatMap((l) => ruledField(l, 1)),
    note(s.source, px(10)),
    note(s.handlingNote),
    note(s.typedNote),
  ];
}

function signOnBody(s: Extract<PaperSheetCopy, { kind: 'signOn' }>, width: number) {
  return [
    title(s.title),
    new Paragraph({ spacing: { before: px(8), after: px(4) }, children: [new TextRun({ text: s.statementLabel, bold: true, size: 18 })] }),
    box(width, px(90), { x: px(6), y: px(4) }, [new Paragraph({ children: [] })]),
    spacer(),
    blankTable(s.columns, SIGN_ON_ROWS, px(28), width),
    note(s.note, px(10)),
    note(s.handlingNote),
    note(s.typedNote),
  ];
}

function notesBody(s: Extract<PaperSheetCopy, { kind: 'notes' }>, width: number) {
  const card = () =>
    box(
      width,
      0,
      { x: px(12), y: px(10) },
      [
        new Paragraph({ spacing: { after: px(6) }, children: [new TextRun({ text: s.title, bold: true, size: 21 })] }),
        ...s.fields.flatMap((f) => [
          new Paragraph({ spacing: { before: px(6) }, children: [new TextRun({ text: f, size: 17, color: LABEL })] }),
          new Paragraph({ spacing: { before: px(8) }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: LINE } }, children: [] }),
        ]),
        new Paragraph({ spacing: { before: px(8) }, children: [new TextRun({ text: s.source, size: 17, color: MUTED })] }),
      ],
      true,
    );
  return [
    ...Array.from({ length: NOTES_CARDS_PER_PAGE }, () => [card(), new Paragraph({ spacing: { after: px(14) }, children: [] })]).flat(),
    note(s.handlingNote),
    note(s.typedNote),
  ];
}

export function buildPaperDocument(sheet: PaperSheetCopy): DocxDocument {
  const landscape = isLandscape(sheet.kind);
  const margin = landscape ? mm(12) : mm(14);
  const width = (landscape ? LETTER.height : LETTER.width) - 2 * margin;
  const children =
    sheet.kind === 'chart'
      ? chartBody(sheet, width)
      : sheet.kind === 'signOn'
        ? signOnBody(sheet, width)
        : sheet.kind === 'notes'
          ? notesBody(sheet, width)
          : sheet.kind === 'incident'
            ? incidentBody(sheet)
            : mapBody(sheet, width);
  return new DocxDocument({
    title: sheet.title,
    styles: STYLES,
    sections: [
      {
        properties: {
          page: {
            size: { ...LETTER, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
            margin: { top: margin, bottom: margin, left: margin, right: margin },
          },
        },
        children,
      },
    ],
  });
}

export async function downloadPaperDocx(sheet: PaperSheetCopy): Promise<void> {
  const blob = await Packer.toBlob(buildPaperDocument(sheet));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${paperFileName(sheet.title)}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// The file name comes from the sheet's title alone.
export function paperFileName(title: string): string {
  return (
    title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 60) || 'sheet'
  );
}
