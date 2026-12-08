// The organizer's own member files, kept on their computer: a member file of handles, usernames, a status
// and the date each was added, and for older folders a list and its sync file. Nothing here reaches the
// server.

export interface RosterMember {
  handle: string;
  username: string | null;
}

export type RosterChange = 'inGroup' | 'joined' | 'renamed' | 'left';

export interface RosterRow {
  handle: string;
  username: string;
  change: RosterChange;
}

// The older sync file: the group's id and, per member handle, the username last written. Never a name.
export interface RosterSync {
  app: 'CollectivvsA roster sync';
  version: 1;
  initiativeId: string;
  written: Record<string, string>;
  updatedAt: string;
}

export interface RosterFileWords {
  header: { id: string; username: string; name: string; change: string; date: string };
  change: Record<RosterChange, string>;
}

export const CSV_BOM = '﻿';
const EOL = '\r\n';

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// A cell starting with =, +, -, @, a tab or a carriage return gets a leading apostrophe, so a username
// cannot run as a spreadsheet formula.
export function inertCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function line(cells: string[]): string {
  return cells.map((c) => csvField(inertCell(c))).join(',');
}

export function appendBlock(rows: RosterRow[], words: RosterFileWords, date: string): string {
  return rows.map((r) => EOL + line([r.handle, r.username, '', words.change[r.change], date])).join('') + EOL;
}

// For an older folder: the rows to add at the end of its list, from what the sync file says was written.
export function rowsSince(written: Record<string, string>, members: RosterMember[]): RosterRow[] {
  const rows: RosterRow[] = [];
  const now = new Set<string>();
  for (const m of members) {
    now.add(m.handle);
    if (!(m.handle in written)) rows.push({ handle: m.handle, username: m.username ?? m.handle, change: 'joined' });
    else if (m.username !== null && written[m.handle] !== m.username) rows.push({ handle: m.handle, username: m.username, change: 'renamed' });
  }
  for (const [handle, username] of Object.entries(written)) {
    if (!now.has(handle)) rows.push({ handle, username, change: 'left' });
  }
  return rows;
}

export function syncFor(initiativeId: string, members: RosterMember[], now: Date, previous: Record<string, string> = {}): RosterSync {
  const written: Record<string, string> = {};
  for (const m of members) written[m.handle] = m.username ?? previous[m.handle] ?? m.handle;
  return { app: 'CollectivvsA roster sync', version: 1, initiativeId, written, updatedAt: now.toISOString() };
}

export const WORKBOOK_FILE = 'member-list.xlsx';
export const MEMBER_FILE = 'member-ids.csv';
export const MEMBER_FILE_PREFIX = 'member-ids';
export const WORKBOOK_TABLE = 'Members';

export interface MemberFileRow {
  handle: string;
  username: string;
  status: string;
  added: string;
}

export interface MemberFileWords {
  header: { id: string; username: string; status: string; added: string };
  status: { inGroup: string; left: string };
}

export function isMemberFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith(MEMBER_FILE_PREFIX) && lower.endsWith('.csv');
}

export function buildMemberFileCsv(rows: MemberFileRow[], words: MemberFileWords): string {
  const h = words.header;
  const out = [line([h.id, h.username, h.status, h.added])];
  for (const r of rows) out.push(line([r.handle, r.username, r.status, r.added]));
  return CSV_BOM + out.join(EOL) + EOL;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.startsWith(CSV_BOM) ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const uninert = (value: string) => (/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value);

// A member file whose rows do not have the app's four columns is refused, so nothing typed into it is
// overwritten.
export function parseMemberFile(text: string): MemberFileRow[] | 'foreign' {
  const [, ...body] = parseCsv(text);
  if (body.some((r) => r.length !== 4)) return 'foreign';
  return body.map(([handle, username, status, added]) => ({ handle: handle!, username: uninert(username!), status: status!, added: added! }));
}

// An update keeps every row in order, one per handle: a member who left stays, marked as left, a name not
// opened here yet keeps the one the file holds, and new members follow, under their handle until their
// name opens. A file that shares no member with this group is taken as another group's.
export function mergeMemberFile(
  previous: MemberFileRow[],
  members: RosterMember[],
  words: MemberFileWords,
  date: string,
): { rows: MemberFileRow[]; changes: number } | 'otherGroup' {
  const current = new Map(members.map((m) => [m.handle, m.username]));
  if (previous.length > 0 && members.length > 0 && !previous.some((r) => current.has(r.handle))) return 'otherGroup';
  let changes = 0;
  const seen = new Set<string>();
  const rows: MemberFileRow[] = [];
  for (const r of previous) {
    if (seen.has(r.handle)) continue;
    seen.add(r.handle);
    const username = current.get(r.handle);
    const next =
      username === undefined ? { ...r, status: words.status.left } : { ...r, username: username ?? r.username, status: words.status.inGroup };
    if (next.username !== r.username || next.status !== r.status) changes++;
    rows.push(next);
  }
  for (const m of members) {
    if (seen.has(m.handle)) continue;
    seen.add(m.handle);
    rows.push({ handle: m.handle, username: m.username ?? m.handle, status: words.status.inGroup, added: date });
    changes++;
  }
  return { rows, changes };
}

export function parseSync(text: string, initiativeId: string): RosterSync | 'invalid' | 'otherGroup' {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'invalid';
  }
  const v = value as Partial<RosterSync> | null;
  if (!v || v.app !== 'CollectivvsA roster sync' || v.version !== 1 || typeof v.initiativeId !== 'string') return 'invalid';
  if (!v.written || typeof v.written !== 'object' || Object.values(v.written).some((u) => typeof u !== 'string')) return 'invalid';
  if (v.initiativeId !== initiativeId) return 'otherGroup';
  return v as RosterSync;
}
