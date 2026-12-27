// How long the server waits for Redis, its job queues and its own health check before giving up.

export const REDIS_SOCKET_MS = 4_000;
export const REDIS_COMMAND_MS = 5_000;
export const HEALTH_CHECK_MS = 2_000;

// Says whether something finished in time. A failure and a wait that ran out count the same.
export async function settleWithin(promise: Promise<unknown>, ms: number): Promise<'fulfilled' | 'rejected'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'rejected'>((resolve) => {
    timer = setTimeout(() => resolve('rejected'), ms);
  });
  try {
    return await Promise.race([promise.then(() => 'fulfilled' as const, () => 'rejected' as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Lets a request wait only a few seconds to add a job to a queue.
export function limitQueueWait<Q extends { add: (...args: never[]) => Promise<unknown> }>(queue: Q, ms = REDIS_COMMAND_MS): Q {
  const add = queue.add.bind(queue) as (...args: unknown[]) => Promise<unknown>;
  const limited = async (...args: unknown[]) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const adding = add(...args);
    adding.catch(() => undefined);
    try {
      return await Promise.race([
        adding,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('queue_add_timeout')), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  queue.add = limited as Q['add'];
  return queue;
}
