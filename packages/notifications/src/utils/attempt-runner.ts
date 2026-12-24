import { NotificationNotStartedError } from '../errors/notification-not-started.error';
import type { AttemptRunner } from '../interfaces/attempt-runner.interface';
import { channelSignal } from './channel-signal';
import { createLimiter } from './create-limiter';
import { untilAborted } from './until-aborted';

/**
 * At most `concurrency` steps at once, each with its own `timeout` and the caller's `signal`.
 * The signal is checked when a step gets its slot: a step still waiting when the caller aborts
 * never runs, and fails with NotificationNotStartedError.
 */
export function attemptRunner(
  concurrency: number,
  timeout: number,
  signal: AbortSignal | undefined,
): AttemptRunner {
  const limit = createLimiter(concurrency);

  return <T>(fn: (attempt: AbortSignal) => Promise<T>): Promise<T> =>
    limit(() => {
      if (signal?.aborted) return Promise.reject(new NotificationNotStartedError(signal.reason));

      const attempt = channelSignal(timeout, signal);
      let running: Promise<T>;

      // Called right here, after the check: never in a later tick the caller could abort first.
      try {
        running = fn(attempt);
      } catch (error) {
        running = Promise.reject(error as Error);
      }

      return untilAborted(running, attempt);
    });
}
