// Draws a check-in code as a QR image that holds only the five digits.
import QRCode from 'qrcode';

export async function generateCheckinQrPngBase64(code: string): Promise<string> {
  const buffer = await QRCode.toBuffer(code, { type: 'png' });
  return buffer.toString('base64');
}
