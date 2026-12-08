// Creates a group's two keys and adds each to the cleanup list as soon as it exists, so that a key left
// behind by a failed creation can still be found and destroyed.

const NOTE_ATTEMPTS = 3;
const NOTE_RETRY_MS = 150;

export async function createBothDeks(
  create: () => Promise<string>,
  onCreated: (dekRef: string) => Promise<void>,
): Promise<[string, string]> {
  const record = async (): Promise<string> => {
    const ref = await create();
    // If adding the key to the list fails three times, creation fails with an error naming the key.
    for (let attempt = 1; ; attempt += 1) {
      try {
        await onCreated(ref);
        return ref;
      } catch (err) {
        if (attempt >= NOTE_ATTEMPTS) {
          throw new Error(
            `initiative DEK ${ref} was created but could NOT be recorded for cleanup after ${NOTE_ATTEMPTS} attempts — ` +
              'destroy it by hand or it will never be reclaimed',
            { cause: err },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, NOTE_RETRY_MS * attempt));
      }
    }
  };
  const settled = await Promise.allSettled([record(), record()]);
  const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failure) throw failure.reason;
  return settled.map((r) => (r as PromiseFulfilledResult<string>).value) as [string, string];
}
