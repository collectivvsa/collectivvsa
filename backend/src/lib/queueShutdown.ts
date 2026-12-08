// Closes a job queue at shutdown, after waiting for its connection to be ready.
interface ClosableQueue {
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
}

export async function closeQueueGracefully(queue: ClosableQueue): Promise<void> {
  await queue.waitUntilReady().catch(() => {
  });
  await queue.close();
}
