// Prepares a photo chosen for a post: re-drawn on this device at most 1600 pixels on its longest side and
// saved as JPEG, which leaves out its metadata (such as GPS location). The photo is not sealed.

const MAX_DIMENSION = 1600;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export class ImageAttachError extends Error {}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new ImageAttachError('image_unreadable'));
    img.src = dataUrl;
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new ImageAttachError('image_unreadable'));
    reader.readAsDataURL(file);
  });
}

export async function fileToStrippedBase64(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new ImageAttachError('not_an_image');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new ImageAttachError('image_too_large');
  }
  const img = await loadImage(await readAsDataUrl(file));
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new ImageAttachError('image_unreadable');
  }
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}
