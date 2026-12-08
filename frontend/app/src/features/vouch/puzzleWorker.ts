// Runs the join puzzle in a background worker: it receives the salt and difficulty and returns the nonce.
/// <reference lib="webworker" />
import { findNonce, type PuzzleInput } from './puzzleCore';

self.onmessage = async (event: MessageEvent<PuzzleInput>) => {
  const nonce = await findNonce(event.data);
  (self as unknown as Worker).postMessage({ nonce });
};
