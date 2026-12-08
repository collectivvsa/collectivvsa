// Turns an operator's uploaded picture into their support avatar: a black silhouette of it on a
// coloured tile, one tile per colour. A tile keeps only the shape of the picture.
import sharp from 'sharp';

export const AVATAR_BLOCK_COLORS: Record<string, string> = {
  blue: '#2868f8',
  cyan: '#08d8d8',
  gold: '#e8a93a',
  lemon: '#f8d808',
  lime: '#38e858',
  magenta: '#f82888',
  orange: '#f85818',
  red: '#f81848',
  violet: '#9848f8',
};
export const AVATAR_COLOR_KEYS = Object.keys(AVATAR_BLOCK_COLORS);

const CANVAS = 288;
const BLOCK = 260;
const BLOCK_XY = 4;
const SHADOW_OFF = 16;
const RADIUS = 34;
const FRAME_GAP = 4;
const FRAME_WIDTH = 9;
const FRAME_PATH_OFFSET = FRAME_GAP + FRAME_WIDTH / 2;
const FRAME_RADIUS = RADIUS - FRAME_PATH_OFFSET;
const SUBJECT_BOX = BLOCK - 2 * (FRAME_GAP + FRAME_WIDTH);

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;

function tileBackgroundSvg(blockColor: string): string {
  const inX = BLOCK_XY + FRAME_PATH_OFFSET;
  const inSize = BLOCK - 2 * FRAME_PATH_OFFSET;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}">
    <rect x="${BLOCK_XY + SHADOW_OFF}" y="${BLOCK_XY + SHADOW_OFF}" width="${BLOCK}" height="${BLOCK}" rx="${RADIUS}" fill="#000000"/>
    <rect x="${BLOCK_XY}" y="${BLOCK_XY}" width="${BLOCK}" height="${BLOCK}" rx="${RADIUS}" fill="${blockColor}"/>
    <rect x="${inX}" y="${inX}" width="${inSize}" height="${inSize}" rx="${FRAME_RADIUS}" fill="none" stroke="#000000" stroke-width="${FRAME_WIDTH}"/>
  </svg>`;
}

async function toSilhouette(input: Buffer): Promise<{ png: Buffer; width: number; height: number }> {
  const base = sharp(input, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS }).rotate();
  const meta = await base.metadata();

  const mask = meta.hasAlpha
    ? base.clone().extractChannel(3)
    : base.clone().greyscale().negate();

  const binaryMask = await mask.threshold(128).toColourspace('b-w').png().toBuffer();

  let subject = sharp(binaryMask);
  try {
    subject = sharp(await sharp(binaryMask).trim({ background: '#000000', threshold: 0 }).png().toBuffer());
  } catch {
    subject = sharp(binaryMask);
  }

  const maskResized = await subject
    .resize({ width: SUBJECT_BOX, height: SUBJECT_BOX, fit: 'inside', withoutEnlargement: false })
    .toColourspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = maskResized.info;

  const png = await sharp({ create: { width, height, channels: 3, background: '#000000' } })
    .joinChannel(maskResized.data, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  return { png, width, height };
}

export interface SupportAvatarTile {
  color: string;
  png: Buffer;
}

function blockClipSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BLOCK}" height="${BLOCK}">
    <rect x="0" y="0" width="${BLOCK}" height="${BLOCK}" rx="${RADIUS}" fill="#ffffff"/>
  </svg>`;
}

async function renderTile(color: string, sil: { png: Buffer; width: number; height: number }): Promise<Buffer> {
  const bg = await sharp(Buffer.from(tileBackgroundSvg(AVATAR_BLOCK_COLORS[color]!))).png().toBuffer();

  const left = Math.round((BLOCK - sil.width) / 2);
  const top = Math.round((BLOCK - sil.height) / 2);
  const onBlock = await sharp({
    create: { width: BLOCK, height: BLOCK, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: sil.png, left, top }])
    .png()
    .toBuffer();
  const clipped = await sharp(onBlock)
    .composite([{ input: Buffer.from(blockClipSvg()), blend: 'dest-in' }])
    .png()
    .toBuffer();

  return sharp(bg).composite([{ input: clipped, left: BLOCK_XY, top: BLOCK_XY }]).png().toBuffer();
}

export async function generateSilhouetteTiles(input: Buffer): Promise<SupportAvatarTile[]> {
  if (input.length > MAX_INPUT_BYTES) throw new Error('image_too_large');
  const sil = await toSilhouette(input);
  const tiles: SupportAvatarTile[] = [];
  for (const color of AVATAR_COLOR_KEYS) {
    tiles.push({ color, png: await renderTile(color, sil) });
  }
  return tiles;
}

// On save, the chosen tile is made again on the server from the upload, rather than taken from the
// browser.
export async function generateSilhouetteTile(input: Buffer, color: string): Promise<Buffer> {
  if (!AVATAR_BLOCK_COLORS[color]) throw new Error('invalid_color');
  const sil = await toSilhouette(input);
  return renderTile(color, sil);
}
