import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { canvas, context, decode } from './assets';

export interface Code { text: string; kind: string }
prepareZXingModule({ overrides: { locateFile: (f: string) => new URL(`ml/${f}`, location.href).href } });
/** Reads every QR code and barcode of a picture, on this computer. */
export async function readCodes(png: Uint8Array): Promise<Code[]> {
  const b = await decode(png), m = 24;
  // Codes need a clear margin, and the selection is often tight.
  for (const k of [1, 2]) {
    const c = canvas(b.width * k + m * 2, b.height * k + m * 2), q = context(c, true);
    q.fillStyle = '#fff'; q.fillRect(0, 0, c.width, c.height); q.imageSmoothingEnabled = false; q.drawImage(b, m, m, b.width * k, b.height * k);
    const found = (await readBarcodes(q.getImageData(0, 0, c.width, c.height), { tryHarder: true, tryInvert: true, tryRotate: true, maxNumberOfSymbols: 20 })).filter(r => r.isValid && r.text);
    if (found.length) return found.map(r => ({ text: r.text, kind: r.format.replace(/^QRCode$/, 'QR') }));
  }
  return [];
}
