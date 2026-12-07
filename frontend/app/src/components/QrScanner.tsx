import { lazy } from 'react';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export function zxingLocateFile(path: string, prefix: string): string {
  return path.endsWith('.wasm') ? zxingWasmUrl : prefix + path;
}

export async function loadQrScanner() {
  const lib = await import('@yudiel/react-qr-scanner');
  lib.setZXingModuleOverrides({ locateFile: zxingLocateFile });
  return { default: lib.Scanner };
}

export const QrScanner = lazy(loadQrScanner);

const CAMERA_ONLY_KINDS: ReadonlySet<string> = new Set([
  'permission-denied',
  'no-camera',
  'in-use',
  'overconstrained',
  'insecure-context',
  'unsupported',
]);

export const READER_CHECK_TIMEOUT_MS = 5_000;

export async function isCodeReaderFailure(err: { kind: string }): Promise<boolean> {
  if (CAMERA_ONLY_KINDS.has(err.kind)) return false;
  const lib = await import('@yudiel/react-qr-scanner');
  const answer = await Promise.race([
    Promise.resolve()
      .then(() => lib.prepareZXingModule({ fireImmediately: true }))
      .then(
        () => 'loaded' as const,
        () => 'failed' as const,
      ),
    new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), READER_CHECK_TIMEOUT_MS)),
  ]);
  return answer === 'failed';
}
