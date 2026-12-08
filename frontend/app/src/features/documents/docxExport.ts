// Builds a Word file of a document on this device and hands it to the browser as a download. Links keep
// their words but not their addresses, and nothing is sent.
import {
  AlignmentType,
  BorderStyle,
  Document as DocxDocument,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  ShadingType,
  TextRun,
  WidthType,
} from 'docx';
import { marked, type Token, type Tokens } from 'marked';

type RunFmt = { bold?: boolean; italics?: boolean; strike?: boolean };

function inlineRuns(tokens: Token[] | undefined, fmt: RunFmt = {}): TextRun[] {
  if (!tokens) return [];
  const runs: TextRun[] = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text': {
        const t = tok as Tokens.Text;
        if (t.tokens) runs.push(...inlineRuns(t.tokens, fmt));
        else runs.push(new TextRun({ text: t.text, ...fmt }));
        break;
      }
      case 'escape':
        runs.push(new TextRun({ text: (tok as Tokens.Escape).text, ...fmt }));
        break;
      case 'strong':
        runs.push(...inlineRuns((tok as Tokens.Strong).tokens, { ...fmt, bold: true }));
        break;
      case 'em':
        runs.push(...inlineRuns((tok as Tokens.Em).tokens, { ...fmt, italics: true }));
        break;
      case 'del':
        runs.push(...inlineRuns((tok as Tokens.Del).tokens, { ...fmt, strike: true }));
        break;
      case 'codespan':
        runs.push(
          new TextRun({
            text: (tok as Tokens.Codespan).text,
            font: CODE,
            shading: { type: ShadingType.CLEAR, fill: CODE_TINT },
            ...fmt,
          }),
        );
        break;
      case 'br':
        runs.push(new TextRun({ text: '', break: 1 }));
        break;
      case 'link':
        runs.push(...inlineRuns((tok as Tokens.Link).tokens, fmt));
        break;
      default:
        if ('text' in tok) runs.push(new TextRun({ text: (tok as { text: string }).text, ...fmt }));
    }
  }
  return runs;
}

function itemRuns(tokens: Token[]): TextRun[] {
  const runs: TextRun[] = [];
  for (const tok of tokens) {
    if (tok.type === 'text') {
      const t = tok as Tokens.Text;
      runs.push(...(t.tokens ? inlineRuns(t.tokens) : [new TextRun(t.text)]));
    } else if (tok.type === 'paragraph') {
      runs.push(...inlineRuns((tok as Tokens.Paragraph).tokens));
    } else if ('text' in tok) {
      runs.push(new TextRun((tok as { text: string }).text));
    }
  }
  return runs;
}

const INK = '16140F';
const BODY = 'Georgia';
const CODE = 'Consolas';

const QUOTE_STYLE = 'DocumentQuote';
const CODE_STYLE = 'DocumentCode';
const CODE_TINT = 'F0EEE6';
const OPEN_QUOTE = '“';
const CLOSE_QUOTE = '”';

const DOC_STYLES = {
  default: {
    document: {
      run: { font: BODY, size: 22, color: INK },
      paragraph: { spacing: { line: 300, after: 160 } },
    },
    title: {
      run: { font: BODY, size: 48, bold: true, color: INK },
      paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 0, after: 480 } },
    },
    heading1: { run: { font: BODY, size: 32, bold: true, color: INK }, paragraph: { spacing: { before: 320, after: 140 } } },
    heading2: { run: { font: BODY, size: 28, bold: true, color: INK }, paragraph: { spacing: { before: 300, after: 140 } } },
    heading3: { run: { font: BODY, size: 24, bold: true, color: INK }, paragraph: { spacing: { before: 260, after: 120 } } },
    heading4: { run: { font: BODY, size: 22, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 120 } } },
    heading5: { run: { font: BODY, size: 22, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 120 } } },
    heading6: { run: { font: BODY, size: 22, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 120 } } },
  },
  paragraphStyles: [
    {
      id: QUOTE_STYLE,
      name: 'Document Quote',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { italics: true, color: INK },
      paragraph: { indent: { left: 180 }, spacing: { before: 120, after: 160 } },
    },
    {
      id: CODE_STYLE,
      name: 'Document Code',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: CODE, size: 20, color: INK },
      paragraph: {
        indent: { left: 120 },
        spacing: { line: 240, before: 0, after: 0 },
        shading: { type: ShadingType.CLEAR, fill: CODE_TINT },
      },
    },
  ],
} as const;

const HEADING_LEVEL = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const NUMBERING_REF = 'doc-ordered';

const CELL_ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT } as const;

function docxTable(tb: Tokens.Table): Table {
  const share = Math.floor(100 / Math.max(tb.header.length, 1));
  const cell = (c: Tokens.TableCell, i: number, header: boolean) =>
    new TableCell({
      width: { size: share, type: WidthType.PERCENTAGE },
      children: [
        new Paragraph({
          alignment: CELL_ALIGN[tb.align[i] ?? 'left'],
          children: inlineRuns(c.tokens, header ? { bold: true } : {}),
        }),
      ],
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: tb.header.map((c, i) => cell(c, i, true)) }),
      ...tb.rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, i, false)) })),
    ],
  });
}

function blockParagraphs(tokens: Token[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case 'heading': {
        const h = tok as Tokens.Heading;
        out.push(new Paragraph({ heading: HEADING_LEVEL[Math.min(h.depth, 6) - 1], children: inlineRuns(h.tokens) }));
        break;
      }
      case 'paragraph':
        out.push(new Paragraph({ children: inlineRuns((tok as Tokens.Paragraph).tokens) }));
        break;
      case 'list': {
        const l = tok as Tokens.List;
        for (const it of l.items) {
          out.push(
            new Paragraph({
              children: itemRuns(it.tokens),
              ...(l.ordered ? { numbering: { reference: NUMBERING_REF, level: 0 } } : { bullet: { level: 0 } }),
            }),
          );
        }
        break;
      }
      case 'blockquote': {
        const inner = (tok as Tokens.Blockquote).tokens;
        const paragraphs = inner.filter((t) => t.type === 'paragraph');
        const first = paragraphs[0];
        const last = paragraphs[paragraphs.length - 1];
        for (const t of inner) {
          if (t.type !== 'paragraph') {
            out.push(...blockParagraphs([t]));
            continue;
          }
          out.push(
            new Paragraph({
              style: QUOTE_STYLE,
              children: [
                ...(t === first ? [new TextRun(OPEN_QUOTE)] : []),
                ...inlineRuns((t as Tokens.Paragraph).tokens),
                ...(t === last ? [new TextRun(CLOSE_QUOTE)] : []),
              ],
            }),
          );
        }
        break;
      }
      case 'code': {
        const lines = (tok as Tokens.Code).text.replace(/\n+$/, '').split('\n');
        for (const line of lines) out.push(new Paragraph({ style: CODE_STYLE, children: [new TextRun(line)] }));
        break;
      }
      case 'table':
        out.push(docxTable(tok as Tokens.Table));
        out.push(new Paragraph({ text: '' }));
        break;
      case 'hr':
        out.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: INK } },
            spacing: { before: 200, after: 200 },
          }),
        );
        break;
      case 'space':
        break;
      case 'text': {
        const t = tok as Tokens.Text;
        out.push(new Paragraph({ children: t.tokens ? inlineRuns(t.tokens) : [new TextRun(t.text)] }));
        break;
      }
      default:
        if ('text' in tok) out.push(new Paragraph({ children: [new TextRun((tok as { text: string }).text)] }));
    }
  }
  return out;
}

export function buildDocument(title: string, markdown: string): DocxDocument {
  return new DocxDocument({
    styles: DOC_STYLES,
    numbering: {
      config: [
        { reference: NUMBERING_REF, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }] },
      ],
    },
    sections: [{ children: [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }), ...blockParagraphs(marked.lexer(markdown))] }],
  });
}

export async function downloadDocx(title: string, markdown: string): Promise<void> {
  const blob = await Packer.toBlob(buildDocument(title, markdown));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFileName(title)}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeFileName(title: string): string {
  return title.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'document';
}
