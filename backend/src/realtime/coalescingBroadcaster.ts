// Used for small groups' agreement counts, the one count still sent live: each is sent after a random
// delay, and updates within it merge into one, so the moment it arrives does not point to who just acted.
// The count is read when it is sent.
import { runDetached } from '../secrets/requestDekCache.js';

export class CoalescingBroadcaster {
  private readonly pending = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly minDelayMs: number,
    private readonly maxDelayMs: number,
  ) {}

  schedule(key: string, fire: () => Promise<void>): void {
    if (this.pending.has(key)) {
      return;
    }
    const span = Math.max(1, this.maxDelayMs - this.minDelayMs);
    const delay = this.minDelayMs + Math.floor(Math.random() * span);
    const timer = setTimeout(() => {
      this.pending.delete(key);
      runDetached(() => {
        void fire().catch(() => {
        });
      });
    }, delay);
    this.pending.set(key, timer);
  }

  clear(): void {
    for (const timer of this.pending.values()) {
      clearTimeout(timer);
    }
    this.pending.clear();
  }
}
