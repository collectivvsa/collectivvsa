import type { Fetcher } from '../api/client';

let generation = 0;
const listeners = new Set<() => void>();

export function onSessionEnd(listener: () => void): void {
  listeners.add(listener);
}

export function endSession(): void {
  generation += 1;
  for (const listener of listeners) listener();
}

export class SessionEndedError extends Error {
  constructor() {
    super('The session this was started in has ended');
    this.name = 'SessionEndedError';
  }
}

export function boundToSession(fetcher: Fetcher): Fetcher {
  const at = generation;
  return ((path: string, options?: unknown) => {
    if (generation !== at) return Promise.reject(new SessionEndedError());
    return (fetcher as (path: string, options?: unknown) => Promise<unknown>)(path, options);
  }) as Fetcher;
}
