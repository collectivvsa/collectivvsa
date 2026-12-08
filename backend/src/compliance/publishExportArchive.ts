// Writes an export to disk in two steps: to a temporary path, flushed to disk, before the export is
// recorded as staged, then to its final path once that is committed. Files are created readable by their
// owner only.
import {
  writeFileSync,
  appendFileSync,
  mkdirSync,
  existsSync,
  renameSync,
  rmSync,
  openSync,
  fsyncSync,
  closeSync,
  readSync,
  writeSync,
} from 'node:fs';
import { dirname, join, basename } from 'node:path';
import type { LawfulExportAttachment } from './exportFrozenInitiative.js';

const stagingJsonPath = (out: string) => `${out}.staging`;
const stagingPayloadPath = (out: string) => `${out}.payload.staging`;
const finalAttachmentsPath = (out: string) => `${out}.attachments`;
const stagingAttachmentsPath = (out: string) => `${out}.attachments.staging`;

// Refuses to start if the destination, or a temporary file left by an earlier run, already exists.
export function assertExportDestinationFree(out: string): void {
  const clashes = [
    out,
    finalAttachmentsPath(out),
    stagingJsonPath(out),
    stagingAttachmentsPath(out),
    stagingPayloadPath(out),
  ].filter((p) => existsSync(p));
  if (clashes.length > 0) {
    throw new Error(
      `refusing to overwrite existing export path(s) (${clashes.join(', ')}) -- choose a fresh --out, or remove ` +
        `the existing archive / a leftover ".staging" remnant from a crashed run first.`,
    );
  }
}

function fsyncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function fsyncDir(dir: string): void {
  let fd: number;
  try {
    fd = openSync(dir, 'r');
  } catch (err) {
    if (process.platform === 'win32') return;
    throw err;
  }
  try {
    fsyncSync(fd);
  } catch (err) {
    if (process.platform !== 'win32') throw err;
  } finally {
    closeSync(fd);
  }
}

export interface StagedArchive {
  finalize(): { attachmentsDir: string | null };
  discard(): void;
}

export function stageExportArchive(
  out: string,
  bundle: { manifest: unknown; payload: unknown; attachments: LawfulExportAttachment[] },
): StagedArchive {
  const staging = openStagedArchive(out);
  for (const a of bundle.attachments) staging.writeAttachment(a);
  return staging.complete(bundle);
}

const COPY_CHUNK_BYTES = 1024 * 1024;

export interface OpenStagedArchive {
  writeAttachment(a: LawfulExportAttachment): void;
  payloadSink(chunk: string): void;
  complete(bundle: { manifest: unknown; payload?: unknown }): StagedArchive;
  discard(): void;
}

// Writes each attachment and the payload as they arrive, then the export file with the manifest first,
// each created exclusively and flushed to disk. A failure before the end removes everything written so
// far.
export function openStagedArchive(out: string): OpenStagedArchive {
  assertExportDestinationFree(out);
  const stagingJson = stagingJsonPath(out);
  const stagingAttachments = stagingAttachmentsPath(out);
  const stagingPayload = stagingPayloadPath(out);
  let hasAttachments = false;
  let payloadStarted = false;
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });

  const cleanUp = () => {
    rmSync(stagingJson, { force: true });
    rmSync(stagingPayload, { force: true });
    rmSync(stagingAttachments, { recursive: true, force: true });
  };

  const staging: OpenStagedArchive = {
    writeAttachment(a: LawfulExportAttachment): void {
      try {
        if (!hasAttachments) {
          mkdirSync(stagingAttachments, { mode: 0o700 });
          hasAttachments = true;
        }
        const p = join(stagingAttachments, basename(a.file));
        writeFileSync(p, a.bytes, { flag: 'wx', mode: 0o600 });
        fsyncFile(p);
      } catch (err) {
        cleanUp();
        throw err;
      }
    },
    payloadSink(chunk: string): void {
      try {
        if (!payloadStarted) {
          writeFileSync(stagingPayload, chunk, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
          payloadStarted = true;
          return;
        }
        appendFileSync(stagingPayload, chunk, { encoding: 'utf8' });
      } catch (err) {
        cleanUp();
        throw err;
      }
    },
    complete(bundle: { manifest: unknown; payload?: unknown }): StagedArchive {
      const streamed = payloadStarted;
      if (streamed === (bundle.payload !== undefined)) {
        cleanUp();
        throw new Error(
          streamed
            ? 'lawful export staging: a payload was streamed AND handed to complete(). One of the two, or the archive would hold whichever won.'
            : 'lawful export staging: no payload was streamed and none was handed to complete(). The archive would carry no evidence.',
        );
      }
      try {
        if (hasAttachments) fsyncDir(stagingAttachments);
        writeFileSync(stagingJson, `{\n  "manifest": ${JSON.stringify(bundle.manifest, null, 2)},\n  "payload": `, {
          encoding: 'utf8',
          flag: 'wx',
          mode: 0o600,
        });
        if (streamed) {
          const src = openSync(stagingPayload, 'r');
          const dst = openSync(stagingJson, 'a');
          try {
            const buf = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
            for (;;) {
              const read = readSync(src, buf, 0, buf.length, null);
              if (read === 0) break;
              writeSync(dst, buf, 0, read);
            }
          } finally {
            closeSync(src);
            closeSync(dst);
          }
        } else {
          appendFileSync(stagingJson, JSON.stringify(bundle.payload), { encoding: 'utf8' });
        }
        appendFileSync(stagingJson, '\n}\n', { encoding: 'utf8' });
        fsyncFile(stagingJson);
        rmSync(stagingPayload, { force: true });
        fsyncDir(dirname(out));
      } catch (err) {
        cleanUp();
        throw err;
      }
      return finalizer();
    },
    discard: cleanUp,
  };

  // Moves the files into place, attachments first and the export file last, so the export file's presence
  // marks a complete archive.
  const finalizer = (): StagedArchive => ({
    finalize(): { attachmentsDir: string | null } {
      const finalAttachments = finalAttachmentsPath(out);
      const parent = dirname(out);
      if (hasAttachments) {
        if (existsSync(finalAttachments)) throw new Error(`final attachments dir already exists: ${finalAttachments}`);
        renameSync(stagingAttachments, finalAttachments);
        fsyncDir(parent);
      }
      if (existsSync(out)) throw new Error(`final archive already exists: ${out}`);
      renameSync(stagingJson, out);
      fsyncDir(parent);
      return { attachmentsDir: hasAttachments ? finalAttachments : null };
    },
    discard: cleanUp,
  });

  return staging;
}
