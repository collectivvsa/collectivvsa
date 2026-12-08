// Prepares an uploaded PDF by copying only its pages into a new file. Document metadata, scripts, embedded
// files and forms are left behind, page links and actions are removed, and the author and title are blank.
import { PDFDocument, PDFName } from 'pdf-lib';

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 200;
const PDF_MAGIC = '%PDF-';

export class PdfError extends Error {}

export interface ProcessedPdf {
  fileName: string;
  byteSize: number;
  bytes: Buffer;
}

// The stored file name keeps only its base name, in plain letters, digits and a few marks, ending in .pdf.
export function sanitizeFileName(raw: string): string {
  const base = raw.replace(/^.*[\\/]/, '');
  const cleaned = base
    .replace(/[^A-Za-z0-9 ._()-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const name = cleaned.slice(0, 120).trim();
  if (!name.replace(/\.pdf$/i, '').trim()) return 'document.pdf';
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

// Refuses a file over 8 MiB, one that is not a PDF, an encrypted one, and one with no pages or over 200.
export async function processUploadedPdf(dataBase64: string, rawFileName: string): Promise<ProcessedPdf> {
  const input = Buffer.from(dataBase64, 'base64');
  if (input.length === 0 || input.length > MAX_INPUT_BYTES) {
    throw new PdfError('file_invalid_size');
  }
  if (input.subarray(0, PDF_MAGIC.length).toString('latin1') !== PDF_MAGIC) {
    throw new PdfError('file_not_pdf');
  }

  let src: PDFDocument;
  try {
    src = await PDFDocument.load(input, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    throw new PdfError('file_unreadable');
  }

  const pageCount = src.getPageCount();
  if (pageCount < 1) {
    throw new PdfError('file_unreadable');
  }
  if (pageCount > MAX_PAGES) {
    throw new PdfError('file_too_complex');
  }

  let out: Uint8Array;
  try {
    const clean = await PDFDocument.create();
    const pages = await clean.copyPages(src, src.getPageIndices());
    for (const page of pages) {
      page.node.delete(PDFName.of('Annots'));
      page.node.delete(PDFName.of('AA'));
      clean.addPage(page);
    }
    clean.setTitle('');
    clean.setAuthor('');
    clean.setSubject('');
    clean.setKeywords([]);
    clean.setProducer('');
    clean.setCreator('');
    out = await clean.save({ useObjectStreams: true });
  } catch {
    throw new PdfError('file_unreadable');
  }

  const bytes = Buffer.from(out);
  return { fileName: sanitizeFileName(rawFileName), byteSize: bytes.length, bytes };
}
