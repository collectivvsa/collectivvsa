// Builds the printable union handoff packet as HTML from the totals it is given, with an optional
// worksheet of blank fields filled in by hand on paper. Every value is escaped.
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

export interface HandoffPacketStat {
  label: string;
  value: string;
}

export interface WorksheetField {
  label: string;
  lines?: number;
}

export interface WorksheetSection {
  title: string;
  note?: string;
  fields: WorksheetField[];
}

export interface HandoffWorksheet {
  heading: string;
  intro: string;
  handlingNote: string;
  sections: WorksheetSection[];
}

function worksheetField(f: WorksheetField): string {
  const lines = Math.max(1, f.lines ?? 1);
  const blanks = Array.from(
    { length: lines },
    () => '<div style="border-bottom:1px solid #aaa;height:24px;margin-bottom:2px;"></div>',
  ).join('');
  return (
    `<div style="margin-bottom:11px;break-inside:avoid;">` +
    `<div style="font-size:12.5px;color:#333;margin-bottom:5px;">${escapeHtml(f.label)}</div>${blanks}</div>`
  );
}

function worksheetSection(s: WorksheetSection): string {
  const note = s.note
    ? ` <span style="font-weight:400;color:#666;font-size:12px;">(${escapeHtml(s.note)})</span>`
    : '';
  return (
    `<div style="margin-bottom:18px;break-inside:avoid;">` +
    `<div style="font-size:14px;font-weight:700;border-bottom:2px solid #14181C;padding-bottom:4px;margin-bottom:10px;">${escapeHtml(s.title)}${note}</div>` +
    s.fields.map(worksheetField).join('') +
    `</div>`
  );
}

function renderWorksheet(w: HandoffWorksheet): string {
  return (
    `<div style="page-break-before:always;padding-top:8px;">` +
    `<div style="font-size:20px;font-weight:700;margin:0 0 8px;">${escapeHtml(w.heading)}</div>` +
    `<div style="font-size:14px;line-height:1.5;color:#333;margin:0 0 14px;">${escapeHtml(w.intro)}</div>` +
    `<div style="font-size:12px;line-height:1.5;color:#666;background:#f4f2ec;border-radius:10px;padding:12px 14px;margin-bottom:20px;">${escapeHtml(w.handlingNote)}</div>` +
    w.sections.map(worksheetSection).join('') +
    `</div>`
  );
}

export function buildHandoffPacketHtml(opts: {
  heading: string;
  intro: string;
  stats: HandoffPacketStat[];
  privacyNote: string;
  generatedLine: string;
  logoSrc: string | null;
  appName: string;
  worksheet?: HandoffWorksheet;
}): string {
  const rows = opts.stats
    .map(
      (s) =>
        `<tr><td style="padding:8px 0;color:#666;font-size:14px;">${escapeHtml(s.label)}</td>` +
        `<td style="padding:8px 0;text-align:right;font-weight:700;font-size:16px;">${escapeHtml(s.value)}</td></tr>`,
    )
    .join('');
  return `<div style="max-width:640px;width:100%;margin:0 auto;background:#ffffff;color:#14181C;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:44px;box-sizing:border-box;">
    <div style="font-size:24px;font-weight:700;margin:0 0 8px;">${escapeHtml(opts.heading)}</div>
    <div style="font-size:15px;line-height:1.5;color:#333;margin:0 0 24px;">${escapeHtml(opts.intro)}</div>
    <table style="width:100%;border-collapse:collapse;border-top:2px solid #14181C;border-bottom:2px solid #14181C;margin-bottom:20px;">${rows}</table>
    <div style="font-size:13px;line-height:1.5;color:#666;background:#f4f2ec;border-radius:10px;padding:14px 16px;margin-bottom:24px;">${escapeHtml(opts.privacyNote)}</div>
    <div style="display:flex;align-items:center;gap:12px;padding-top:16px;border-top:1px solid #e0e0e0;color:#666;font-size:12px;">
      <span>${escapeHtml(opts.generatedLine)}</span>
      ${
        opts.logoSrc
          ? `<img src="${escapeHtml(opts.logoSrc)}" alt="${escapeHtml(opts.appName)}" style="height:28px;width:auto;display:block;margin-left:auto;"/>`
          : `<span style="margin-left:auto;font-size:16px;font-weight:700;color:#14181C;">${escapeHtml(opts.appName)}</span>`
      }
    </div>
    ${opts.worksheet ? renderWorksheet(opts.worksheet) : ''}
  </div>`;
}
