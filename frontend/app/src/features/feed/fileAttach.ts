// Checks a PDF chosen for a post (its type, and at most 8 MiB) and reads it for sending. The file is not
// cleaned or sealed in the browser.

export const MAX_PDF_BYTES = 8 * 1024 * 1024;

export class FileAttachError extends Error {}

export interface PdfAttachment {
  dataBase64: string;
  fileName: string;
}

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new FileAttachError('file_unreadable'));
    reader.readAsDataURL(file);
  });
}

export async function fileToPdfAttachment(file: File): Promise<PdfAttachment> {
  if (!isPdf(file)) {
    throw new FileAttachError('not_a_pdf');
  }
  if (file.size === 0 || file.size > MAX_PDF_BYTES) {
    throw new FileAttachError('file_too_large');
  }
  return { dataBase64: await readAsBase64(file), fileName: file.name };
}
