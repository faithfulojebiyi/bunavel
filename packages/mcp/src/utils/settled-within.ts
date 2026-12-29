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

/**
 * The outcome of the work `start` begins, or a rejection with the signal's reason as soon as
 * it aborts; an already-aborted signal doesn't start it. A failure of the work after the abort
 * won goes to `late` (dropped without one), never unhandled.
 */
export function settledUnlessAborted<T>(
  start: () => T | Promise<T>,
  signal: AbortSignal,
  late: (error: unknown) => void = () => {},
): Promise<T> {
  // A reporter that throws (an app's onUnhandledError) has nobody to throw to here.
  const report = (error: unknown) => {
    try {
      late(error);
    } catch {
      // Dropped: the work was abandoned and its failure already passed to `late`.
    }
  };

  if (signal.aborted) return Promise.reject(signal.reason);

  const work = Promise.try(start);

  const { promise, resolve, reject } = Promise.withResolvers<T>();
  let abandoned = false;

  const abort = () => {
    abandoned = true;
    reject(signal.reason);
  };

  signal.addEventListener('abort', abort, { once: true });
  work
    .then(resolve, (error: unknown) => (abandoned ? report(error) : reject(error)))
    .finally(() => signal.removeEventListener('abort', abort));

  return promise;
}

/**
 * Whether `error`, thrown once `reason` aborted the call, is that cancellation: the reason
 * itself, an AbortError (work aborted through a controller of its own, or a client library's
 * own abort error, thrown without the reason), or an error caused (through `cause`) by either, as an interceptor wrapping a
 * cancellation throws. A TimeoutError (a fetch's own deadline) is a failure of its own.
 */
export function causedByAbort(error: unknown, reason: unknown): boolean {
  let current = error;

  for (let depth = 0; depth < 8 && current !== undefined && current !== null; depth++) {
    if (current === reason) return true;

    if (current instanceof Error && current.name === 'AbortError') return true;

    current = (current as { cause?: unknown }).cause;
  }

  return false;
}
