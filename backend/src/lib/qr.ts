// Draws text, such as a join link, as a QR code image.
import QRCode from 'qrcode';

export async function generateQrPngBase64(text: string): Promise<string> {
  const buffer = await QRCode.toBuffer(text, { type: 'png', margin: 1, width: 512 });
  return buffer.toString('base64');
}
