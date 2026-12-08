// Builds the paper sheets as HTML for printing: blank tables, boxes and ruled lines to fill in by hand.
// All text is escaped.

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

const PAGE = 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;';
const H1 = 'font-size:20px;margin:0 0 6px;';
const NOTE = 'font-size:11px;color:#444;margin:0 0 10px;';
const CELL = 'border:1px solid #888;padding:4px 6px;font-size:11px;text-align:left;vertical-align:top;';

export function columnShares(columns: number, weights?: readonly number[]): number[] {
  if (!weights || weights.length !== columns) return Array.from({ length: columns }, () => 1 / Math.max(columns, 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / total);
}

function blankTable(columns: string[], rows: number, rowHeight: number, weights?: readonly number[]): string {
  const cols = columnShares(columns.length, weights)
    .map((s) => `<col style="width:${(s * 100).toFixed(2)}%;">`)
    .join('');
  const head = columns.map((c) => `<th style="${CELL}background:#f2f2f2;">${escapeHtml(c)}</th>`).join('');
  const blank = columns.map(() => `<td style="${CELL}height:${rowHeight}px;"></td>`).join('');
  const body = Array.from({ length: rows }, () => `<tr>${blank}</tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;table-layout:fixed;"><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export const WALL_CHART_ROWS = 16;
export const SIGN_ON_ROWS = 18;

export function isLandscape(kind: string): boolean {
  return kind === 'chart' || kind === 'map';
}

export const WALL_CHART_WEIGHTS = [2, 1.5, 1, 1.5, 1.5, 0.9, 0.9, 0.9, 2] as const;

export function buildWallChartHtml(opts: { title: string; intro: string; columns: string[]; handlingNote: string }): string {
  return (
    `<div style="${PAGE}">` +
    `<h1 style="${H1}">${escapeHtml(opts.title)}</h1>` +
    `<p style="${NOTE}">${escapeHtml(opts.intro)}</p>` +
    blankTable(opts.columns, WALL_CHART_ROWS, 26, WALL_CHART_WEIGHTS) +
    `<p style="${NOTE}margin-top:10px;">${escapeHtml(opts.handlingNote)}</p>` +
    `</div>`
  );
}

export function buildSignOnHtml(opts: {
  title: string;
  statementLabel: string;
  columns: string[];
  note: string;
  handlingNote: string;
}): string {
  return (
    `<div style="${PAGE}">` +
    `<h1 style="${H1}">${escapeHtml(opts.title)}</h1>` +
    `<p style="font-size:12px;font-weight:600;margin:8px 0 4px;">${escapeHtml(opts.statementLabel)}</p>` +
    `<div style="border:1px solid #888;height:90px;margin-bottom:12px;"></div>` +
    blankTable(opts.columns, SIGN_ON_ROWS, 28) +
    `<p style="${NOTE}margin-top:10px;">${escapeHtml(opts.note)}</p>` +
    `<p style="${NOTE}">${escapeHtml(opts.handlingNote)}</p>` +
    `</div>`
  );
}

export const NOTES_CARDS_PER_PAGE = 2;

export function buildConversationNotesHtml(opts: { title: string; fields: string[]; source: string; handlingNote: string }): string {
  const card =
    `<div style="border:1px solid #888;padding:10px 12px;margin-bottom:14px;break-inside:avoid;">` +
    `<p style="font-size:14px;font-weight:700;margin:0 0 6px;">${escapeHtml(opts.title)}</p>` +
    opts.fields
      .map(
        (f) =>
          `<p style="font-size:11px;margin:6px 0 0;color:#333;">${escapeHtml(f)}</p>` +
          `<div style="border-bottom:1px solid #aaa;height:22px;"></div>`,
      )
      .join('') +
    `<p style="${NOTE}margin:8px 0 0;">${escapeHtml(opts.source)}</p>` +
    `</div>`;
  return (
    `<div style="${PAGE}">` +
    Array.from({ length: NOTES_CARDS_PER_PAGE }, () => card).join('') +
    `<p style="${NOTE}">${escapeHtml(opts.handlingNote)}</p>` +
    `</div>`
  );
}

export const INCIDENT_LINES = [1, 1, 2, 9, 3, 3] as const;
const RULED_LINE = 28;

function ruledFields(fields: string[], lines: readonly number[]): string {
  return fields
    .map(
      (f, i) =>
        `<p style="font-size:11px;margin:8px 0 0;color:#333;">${escapeHtml(f)}</p>` +
        Array.from({ length: lines[i] ?? 1 }, () => `<div style="border-bottom:1px solid #aaa;height:${RULED_LINE}px;"></div>`).join(''),
    )
    .join('');
}

export function buildIncidentNotesHtml(opts: { title: string; fields: string[]; source: string; handlingNote: string }): string {
  return (
    `<div style="${PAGE}">` +
    `<h1 style="${H1}">${escapeHtml(opts.title)}</h1>` +
    ruledFields(opts.fields, INCIDENT_LINES) +
    `<p style="${NOTE}margin-top:12px;">${escapeHtml(opts.source)}</p>` +
    `<p style="${NOTE}">${escapeHtml(opts.handlingNote)}</p>` +
    `</div>`
  );
}

export const MAP_BOX_HEIGHT = 380;

export function buildWorkplaceMapHtml(opts: { title: string; boxLabel: string; lines: string[]; source: string; handlingNote: string }): string {
  return (
    `<div style="${PAGE}">` +
    `<h1 style="${H1}">${escapeHtml(opts.title)}</h1>` +
    `<p style="font-size:12px;font-weight:600;margin:4px 0 4px;">${escapeHtml(opts.boxLabel)}</p>` +
    `<div style="border:1px solid #888;height:${MAP_BOX_HEIGHT}px;margin-bottom:6px;"></div>` +
    ruledFields(opts.lines, opts.lines.map(() => 1)) +
    `<p style="${NOTE}margin-top:10px;">${escapeHtml(opts.source)}</p>` +
    `<p style="${NOTE}">${escapeHtml(opts.handlingNote)}</p>` +
    `</div>`
  );
}
