/// <reference lib="webworker" />
import { findNonce, type PuzzleInput } from './puzzleCore';

self.onmessage = async (event: MessageEvent<PuzzleInput>) => {
  const nonce = await findNonce(event.data);
  (self as unknown as Worker).postMessage({ nonce });
};
