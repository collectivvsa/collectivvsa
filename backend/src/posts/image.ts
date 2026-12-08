// Prepares an uploaded photo: it is decoded and re-encoded as JPEG, which drops its metadata (such as GPS
// location and device details), and scaled to at most 1600 pixels on its longest side.
import sharp from 'sharp';

const MAX_DIMENSION = 1600;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;

export class ImageError extends Error {}

export interface ProcessedImage {
  mimeType: string;
  bytes: Buffer;
}

export async function processUploadedImage(dataBase64: string): Promise<ProcessedImage> {
  const input = Buffer.from(dataBase64, 'base64');
  if (input.length === 0 || input.length > MAX_INPUT_BYTES) {
    throw new ImageError('image_invalid_size');
  }
  try {
    const bytes = await sharp(input, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { mimeType: 'image/jpeg', bytes };
  } catch {
    throw new ImageError('image_unreadable');
  }
}
