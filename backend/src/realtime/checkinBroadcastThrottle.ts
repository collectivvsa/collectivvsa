// Sends a group's check-in count update at most once per short interval, rather than once per check-in.
import { runDetached } from '../secrets/requestDekCache.js';

export class CheckinBroadcastThrottle {
  private readonly pending = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly coalesceMs: number,
    private readonly onFire: (initiativeId: string) => Promise<void>,
  ) {}

  schedule(initiativeId: string): void {
    if (this.pending.has(initiativeId)) {
      return;
    }
    const timer = setTimeout(() => {
      this.pending.delete(initiativeId);
      runDetached(() => {
        void this.onFire(initiativeId);
      });
    }, this.coalesceMs);
    this.pending.set(initiativeId, timer);
  }

  clear(): void {
    for (const timer of this.pending.values()) {
      clearTimeout(timer);
    }
    this.pending.clear();
  }
}
