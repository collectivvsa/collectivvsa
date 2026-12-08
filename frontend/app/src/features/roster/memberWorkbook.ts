// Fills the organizer's names workbook once, when it is made: a row per member with handle, username,
// status and date added. The real name and notes columns start empty, and the app never opens the workbook
// again.
import JSZip from 'jszip';
import { WORKBOOK_TEMPLATES } from './memberWorkbookTemplates';
import type { MemberFileRow } from './rosterFile';

export type WorkbookLanguage = keyof typeof WORKBOOK_TEMPLATES;

const LAST_COLUMN = 'F';

export function templateBytes(language: WorkbookLanguage): Uint8Array {
  const binary = atob(WORKBOOK_TEMPLATES[language]);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function cell(ref: string, value: string): string {
  return value === '' ? '' : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
}

function replaceOnce(xml: string, pattern: RegExp, replacement: string, part: string): string {
  if (!pattern.test(xml)) throw new Error(`${part}: the template no longer has ${pattern}`);
  return xml.replace(pattern, replacement);
}

export async function fillMemberWorkbook(template: Uint8Array, rows: MemberFileRow[]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(template);
  const read = (name: string) => zip.file(name)!.async('string');
  const last = Math.max(2, rows.length + 1);
  const extent = `A1:${LAST_COLUMN}${last}`;

  let sheet = await read('xl/worksheets/sheet1.xml');
  const header = /<row r="1"[^>]*>.*?<\/row>/s.exec(sheet)?.[0];
  if (!header) throw new Error('sheet1.xml: the template has no header row');
  const body = rows.length
    ? rows
        .map((r, i) => {
          const n = i + 2;
          return `<row r="${n}">${cell(`A${n}`, r.handle)}${cell(`B${n}`, r.username)}${cell(`C${n}`, r.status)}${cell(`D${n}`, r.added)}</row>`;
        })
        .join('')
    : '<row r="2"/>';
  sheet = replaceOnce(sheet, /<sheetData>.*<\/sheetData>/s, `<sheetData>${header}${body}</sheetData>`, 'sheet1.xml');
  sheet = replaceOnce(sheet, /<dimension ref="[^"]*"\/>/, `<dimension ref="${extent}"/>`, 'sheet1.xml');
  zip.file('xl/worksheets/sheet1.xml', sheet);

  let table = await read('xl/tables/table1.xml');
  table = replaceOnce(table, / ref="A1:F\d+"/, ` ref="${extent}"`, 'table1.xml');
  table = replaceOnce(table, /<autoFilter ref="A1:F\d+"/, `<autoFilter ref="${extent}"`, 'table1.xml');
  zip.file('xl/tables/table1.xml', table);

  const workbook = replaceOnce(await read('xl/workbook.xml'), /!\$A\$1:\$F\$\d+</, `!$A$1:$${LAST_COLUMN}$${last}<`, 'workbook.xml');
  zip.file('xl/workbook.xml', workbook);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function memberWorkbook(language: WorkbookLanguage, rows: MemberFileRow[]): Promise<Blob> {
  const bytes = await fillMemberWorkbook(templateBytes(language), rows);
  return new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
