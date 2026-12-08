// The check an uploaded image or PDF passes before it is stored. Only a stand-in that passes every file
// exists, and production refuses to use it while uploads are turned on.
import type { Config } from '../config.js';

export interface ScanResult {
  safe: boolean;
  detail?: string;
}

export interface ContentScanner {
  scan(bytes: Buffer, mimeType: string): Promise<ScanResult>;
}

export class NoopContentScanner implements ContentScanner {
  async scan(): Promise<ScanResult> {
    return { safe: true };
  }
}

export function createContentScanner(config: Config): ContentScanner {
  if (config.csamScanner === 'photodna') {
    throw new Error('CSAM_SCANNER=photodna is not implemented yet — the PhotoDNA/CSAI-Match integration is ASSUME-8 (vendor).');
  }
  if (config.isProduction && config.mediaUploadsEnabled) {
    throw new Error('NoopContentScanner must never scan uploads in production — configure a real CSAM_SCANNER (CONF-7 / ASSUME-8).');
  }
  return new NoopContentScanner();
}
