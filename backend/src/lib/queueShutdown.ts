interface ClosableQueue {
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
}

export async function closeQueueGracefully(queue: ClosableQueue): Promise<void> {
  await queue.waitUntilReady().catch(() => {
  });
  await queue.close();
}
