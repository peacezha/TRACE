/** 简单并发上限执行器（worker pool）。 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index]);
      }
    }),
  );
  return results;
}

/** Stop waiting even when a custom upstream adapter ignores AbortSignal. */
export async function waitForRequest<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return request;
  let onAbort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([request, cancelled]);
  } finally {
    signal.removeEventListener('abort', onAbort!);
  }
}

/** Only identical concurrent reads share work. One tab closing must not cancel another tab's request. */
export class SharedRequests<T> {
  private active = new Map<string, { controller: AbortController; promise: Promise<T>; readers: number }>();

  async run(key: string, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    let entry = this.active.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = start(controller.signal).finally(() => {
        if (this.active.get(key)?.controller === controller) this.active.delete(key);
      });
      entry = { controller, promise, readers: 0 };
      this.active.set(key, entry);
    }
    entry.readers++;
    try {
      return await waitForRequest(entry.promise, signal);
    } finally {
      entry.readers--;
      if (entry.readers === 0 && this.active.get(key) === entry) {
        this.active.delete(key);
        entry.controller.abort();
      }
    }
  }
}
