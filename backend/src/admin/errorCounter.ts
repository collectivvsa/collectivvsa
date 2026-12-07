export interface ErrorCounterEntry {
  route: string;
  statusClass: string;
  count: number;
}

export interface ErrorCounter {
  record(method: string, route: string | undefined, status: number): void;
  snapshot(): ErrorCounterEntry[];
  reset(): void;
}

export function createErrorCounter(): ErrorCounter {
  const counts = new Map<string, number>();
  return {
    record(method, route, status) {
      const statusClass = `${Math.floor(status / 100)}xx`;
      const key = `${route === undefined ? 'unknown' : `${method} ${route}`} ${statusClass}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    },
    snapshot() {
      return [...counts.entries()]
        .map(([key, count]) => {
          const sep = key.lastIndexOf(' ');
          return { route: key.slice(0, sep), statusClass: key.slice(sep + 1), count };
        })
        .sort((a, b) => b.count - a.count);
    },
    reset() {
      counts.clear();
    },
  };
}
