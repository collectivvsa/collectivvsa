// Draws a QR code in the browser, so the flyer's join link, invite words included, does not go to the
// server to be drawn.
import qrcode from 'qrcode-generator';

export function qrDataUrl(text: string): string {
  if (!/^[\x20-\x7e]*$/.test(text)) throw new Error('qrDataUrl takes printable ASCII only');
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return qr.createDataURL(8, 4);
}
