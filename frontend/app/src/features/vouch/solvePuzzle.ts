// Solves the join puzzle asked before a code-only join, in a background worker when the browser has one
// and on the page otherwise. The work is the same either way.
import type { JoinPuzzle, SolvedJoinPuzzle } from '../../api/vouch';
import { findNonce } from './puzzleCore';

export async function solveJoinPuzzle(puzzle: JoinPuzzle): Promise<SolvedJoinPuzzle> {
  if (typeof Worker !== 'undefined') {
    try {
      const nonce = await new Promise<string>((resolve, reject) => {
        const worker = new Worker(new URL('./puzzleWorker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<{ nonce: string }>) => {
          resolve(event.data.nonce);
          worker.terminate();
        };
        worker.onerror = (err) => {
          reject(err);
          worker.terminate();
        };
        worker.postMessage({ salt: puzzle.salt, difficulty: puzzle.difficulty });
      });
      return { ...puzzle, nonce };
    } catch {
    }
  }
  return { ...puzzle, nonce: await findNonce(puzzle) };
}
