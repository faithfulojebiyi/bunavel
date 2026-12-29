import { heldWorkCap } from '@bunavel/core/internal';

/** close()'s abort reason, told apart from a client's cancellation. */
export const SERVER_CLOSING = new DOMException('The server is closing', 'AbortError');

/** How long shutdown waits for calls: the app's shutdownTimeout (0 or less: not at all). */
export function shutdownCap(timeout: number): number {
  return timeout > 0 ? heldWorkCap(timeout) : 0;
}

/** Waits for `promises` to settle, at most `ms`; the timer keeps the process alive meanwhile. */
export async function settledWithin(
  promises: Iterable<Promise<unknown>>,
  ms: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    // Kept ref'd: with only a stuck call pending, the process must not exit mid close().
    timer = setTimeout(resolve, ms);
  });

  await Promise.race([Promise.allSettled(promises), cap]);
  clearTimeout(timer);
}

/**
 * Runs the tasks given to it one after another, in the order they were given. A task whose
 * `signal` aborts (cancelled, or the server closing) frees the next one once its own turn came,
 * never before the tasks ahead of it settled.
 */
export function serially(): <T>(task: () => Promise<T>, signal: AbortSignal) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();

  return (task, signal) => {
    const ahead = queue;
    const run = ahead.then(task);
    const aborted = new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => resolve(), { once: true });
    });

    queue = Promise.race([run, ahead.then(() => aborted)]).catch(() => {});

    return run;
  };
}
