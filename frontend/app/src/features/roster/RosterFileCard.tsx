// The organizer's card for their own member files on their computer: a names workbook and a member file.
// The app reads only the member file or an older sync file, never the workbook or the older list, which
// hold names. Nothing from these files is sent to the server.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { getParticipantsPage } from '../../api/participants';
import { settledShownName } from '../../crypto/openedNames';
import {
  appendBlock,
  buildMemberFileCsv,
  CSV_BOM,
  isMemberFileName,
  MEMBER_FILE,
  mergeMemberFile,
  parseMemberFile,
  parseSync,
  rowsSince,
  syncFor,
  WORKBOOK_FILE,
  type MemberFileRow,
  type MemberFileWords,
  type RosterFileWords,
  type RosterMember,
} from './rosterFile';

interface WritableFile {
  seek(position: number): Promise<void>;
  write(data: string | Blob): Promise<void>;
  close(): Promise<void>;
}
interface FileHandle {
  getFile(): Promise<File>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<WritableFile>;
}
interface DirectoryHandle {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
}
type PickDirectory = (options?: { mode?: 'readwrite'; id?: string }) => Promise<DirectoryHandle>;

function directoryPicker(): PickDirectory | null {
  const w = window as unknown as { showDirectoryPicker?: PickDirectory };
  return typeof w.showDirectoryPicker === 'function' ? w.showDirectoryPicker.bind(window) : null;
}

function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function wordsFor(t: TFunction): RosterFileWords {
  return {
    header: {
      id: t('rosterFile.colId'),
      username: t('rosterFile.colUsername'),
      name: t('rosterFile.colName'),
      change: t('rosterFile.colChange'),
      date: t('rosterFile.colDate'),
    },
    change: {
      inGroup: t('rosterFile.changeInGroup'),
      joined: t('rosterFile.changeJoined'),
      renamed: t('rosterFile.changeRenamed'),
      left: t('rosterFile.changeLeft'),
    },
  };
}

function memberWords(t: TFunction): MemberFileWords {
  return {
    header: { id: t('rosterFile.colId'), username: t('rosterFile.colUsername'), status: t('rosterFile.colStatus'), added: t('rosterFile.colAdded') },
    status: { inGroup: t('rosterFile.changeInGroup'), left: t('rosterFile.changeLeft') },
  };
}

function download(name: string, data: string | Blob, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const isMissing = (err: unknown) => err instanceof DOMException && err.name === 'NotFoundError';
const isCancel = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

async function exists(dir: DirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

async function writeWhole(dir: DirectoryHandle, name: string, data: string | Blob) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

type Status = { kind: 'ok' | 'error'; text: string } | null;

// The file names are fixed, the same in every language, and name neither the app nor the group.
const LIST_NAME = 'members.csv';
const SYNC_NAME = 'members-sync.json';
const newRowsName = (date: string) => `new-members-${date}.csv`;

export function RosterFileCard({ initiativeId }: { initiativeId: string }) {
  const { t, i18n } = useTranslation();
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pick = directoryPicker();
  const language = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('es') ? 'es' : 'en';

  // Every member except the organizer, a page at a time: each handle with the name this device opened and
  // checked. A name that does not open goes into the file empty.
  async function members(): Promise<RosterMember[]> {
    const out: RosterMember[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = await getParticipantsPage(authFetch, initiativeId, cursor);
      const named = await Promise.all(page.participants.filter((p) => !p.isOrganizer).map(async (p) => ({ handle: p.handle, username: await settledShownName(p.name, p.username, p.handle) })));
      out.push(...named);
      if (!page.pagination.hasMore || !page.pagination.cursor) return out;
      cursor = page.pagination.cursor;
    }
  }

  async function run(work: () => Promise<Status>) {
    setBusy(true);
    setStatus(null);
    try {
      setStatus(await work());
    } catch (err) {
      setStatus(isCancel(err) ? null : { kind: 'error', text: t('rosterFile.errorWrite') });
    } finally {
      setBusy(false);
    }
  }

  async function workbook(rows: MemberFileRow[]): Promise<Blob> {
    const { memberWorkbook } = await import('./memberWorkbook');
    return memberWorkbook(language, rows);
  }

  async function merged(previousText: string | null): Promise<{ rows: MemberFileRow[]; changes: number } | Status> {
    const previous = previousText === null ? [] : parseMemberFile(previousText);
    if (previous === 'foreign') return { kind: 'error', text: t('rosterFile.errorForeign') };
    const next = mergeMemberFile(previous, await members(), memberWords(t), today());
    if (next === 'otherGroup') return { kind: 'error', text: t('rosterFile.errorOtherGroup') };
    return next;
  }

  // Making the files: with folder access both go into the chosen folder, never over an existing workbook,
  // and a member file already there is brought up to date. Without it, both are downloaded.
  const create = () =>
    run(async () => {
      if (!pick) {
        const next = (await merged(null)) as { rows: MemberFileRow[] };
        download(WORKBOOK_FILE, await workbook(next.rows));
        download(MEMBER_FILE, buildMemberFileCsv(next.rows, memberWords(t)));
        return { kind: 'ok', text: t('rosterFile.created', { count: next.rows.length }) };
      }
      const dir = await pick({ mode: 'readwrite', id: 'collectivvsa-roster' });
      if (await exists(dir, WORKBOOK_FILE)) return { kind: 'error', text: t('rosterFile.errorExists') };
      const previousText = (await exists(dir, MEMBER_FILE)) ? await (await (await dir.getFileHandle(MEMBER_FILE)).getFile()).text() : null;
      const next = await merged(previousText);
      if (!next || !('rows' in next)) return next;
      await writeWhole(dir, MEMBER_FILE, buildMemberFileCsv(next.rows, memberWords(t)));
      await writeWhole(dir, WORKBOOK_FILE, await workbook(next.rows));
      return { kind: 'ok', text: t('rosterFile.created', { count: next.rows.length }) };
    });

  // Updating rewrites only the member file. An older folder gets new rows added at the end of its list,
  // which is opened for writing at its end and never read.
  const update = () =>
    run(async () => {
      if (!pick) {
        fileInput.current?.click();
        return null;
      }
      const dir = await pick({ mode: 'readwrite', id: 'collectivvsa-roster' });
      if (!(await exists(dir, MEMBER_FILE))) return (await exists(dir, SYNC_NAME)) ? updateList(dir) : { kind: 'error', text: t('rosterFile.errorNoMemberFile') };
      const next = await merged(await (await (await dir.getFileHandle(MEMBER_FILE)).getFile()).text());
      if (!next || !('rows' in next)) return next;
      if (next.changes === 0) return { kind: 'ok', text: t('rosterFile.nothingNew') };
      await writeWhole(dir, MEMBER_FILE, buildMemberFileCsv(next.rows, memberWords(t)));
      return { kind: 'ok', text: t('rosterFile.updated', { count: next.changes }) };
    });

  async function updateList(dir: DirectoryHandle): Promise<Status> {
    const sync = parseSync(await (await (await dir.getFileHandle(SYNC_NAME)).getFile()).text(), initiativeId);
    if (sync === 'invalid' || sync === 'otherGroup') return { kind: 'error', text: t('rosterFile.errorNoSync') };
    let listFile: FileHandle;
    try {
      listFile = await dir.getFileHandle(LIST_NAME);
    } catch (err) {
      if (isMissing(err)) return { kind: 'error', text: t('rosterFile.errorNoList') };
      throw err;
    }
    const list = await members();
    const rows = rowsSince(sync.written, list);
    if (rows.length === 0) return { kind: 'ok', text: t('rosterFile.nothingNew') };
    const size = (await listFile.getFile()).size;
    const w = await listFile.createWritable({ keepExistingData: true });
    await w.seek(size);
    await w.write(appendBlock(rows, wordsFor(t), today()));
    await w.close();
    await writeWhole(dir, SYNC_NAME, JSON.stringify(syncFor(initiativeId, list, new Date(), sync.written)));
    return { kind: 'ok', text: t('rosterFile.added', { count: rows.length }) };
  }

  // Without folder access, a file chosen by hand is read only if its name ends in .json or is named like
  // the member file. Anything else, the workbook included, is not read.
  const updateFromFile = (file: File) =>
    run(async () => {
      if (file.name.toLowerCase().endsWith('.json')) {
        const sync = parseSync(await file.text(), initiativeId);
        if (sync === 'invalid' || sync === 'otherGroup') return { kind: 'error', text: t('rosterFile.errorNoSync') };
        const list = await members();
        const rows = rowsSince(sync.written, list);
        if (rows.length === 0) return { kind: 'ok', text: t('rosterFile.nothingNew') };
        download(newRowsName(today()), CSV_BOM + appendBlock(rows, wordsFor(t), today()).replace(/^\r\n/, ''));
        download(SYNC_NAME, JSON.stringify(syncFor(initiativeId, list, new Date(), sync.written)), 'application/json');
        return { kind: 'ok', text: t('rosterFile.downloadedNew', { count: rows.length }) };
      }
      if (!isMemberFileName(file.name)) return { kind: 'error', text: t('rosterFile.errorPickMemberFile') };
      const next = await merged(await file.text());
      if (!next || !('rows' in next)) return next;
      if (next.changes === 0) return { kind: 'ok', text: t('rosterFile.nothingNew') };
      download(MEMBER_FILE, buildMemberFileCsv(next.rows, memberWords(t)));
      return { kind: 'ok', text: t('rosterFile.downloadedUpdated', { count: next.changes }) };
    });

  return (
    <Card className="mb-5" data-testid="roster-file">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('rosterFile.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('rosterFile.intro')}</p>
        </div>
        <NoteMark name="folder" className="shrink-0" fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" {...cardMark('folder')} />
      </div>
      <p className="text-muted text-[11px] mb-3">{pick ? t('rosterFile.folderNote') : t('rosterFile.downloadNote')}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={() => void create()} disabled={busy}>
          {pick ? t('rosterFile.createCta') : t('rosterFile.downloadCta')}
        </Button>
        <Button variant="secondary" onClick={() => void update()} disabled={busy}>
          {pick ? t('rosterFile.updateCta') : t('rosterFile.downloadNewCta')}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv,.json,application/json"
          className="hidden"
          aria-label={t('rosterFile.syncPickLabel')}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void updateFromFile(f);
          }}
        />
      </div>
      {status && (
        <p role={status.kind === 'error' ? 'alert' : 'status'} className={`mt-3 text-[13px] ${status.kind === 'error' ? 'text-danger-fg' : 'text-muted'}`}>
          {status.text}
        </p>
      )}
    </Card>
  );
}
