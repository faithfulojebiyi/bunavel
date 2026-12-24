/**
 * `promise`, or a rejection with the signal's reason as soon as `signal` aborts: a channel that
 * ignores its signal can't hold a send past the timeout. The work itself may still finish later.
 */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});

    return Promise.reject(signal.reason as Error);
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason as Error);

    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error as Error);
      },
    );
  });
}
