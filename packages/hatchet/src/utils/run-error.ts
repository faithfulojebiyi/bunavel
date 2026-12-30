import { HatchetRunFailedError } from '../errors';
import { IdempotencyCollisionError } from './peers';

/** The SDK's HatchetError, which its entry doesn't export: the class this one extends. */
const HatchetError: unknown = Object.getPrototypeOf(IdempotencyCollisionError);

/**
 * What a failed run rejects with; any other error, such as a lost connection, is returned as it
 * is. The SDK reports a failed run in three ways: a list of errors; inside a durable task, a
 * HatchetError; and an Error for a run that failed before it reached a worker. The last two are also
 * what it throws for some wrong options (`sticky` for a task the worker doesn't have), which can't
 * be told apart.
 */
export function runError(taskName: string, error: unknown, inDurableTask = false): unknown {
  if (Array.isArray(error)) return new HatchetRunFailedError(taskName, error.map(message));

  // One with a cause wraps a failed request. A plain Error in a durable task is a lost stream.
  if (
    error instanceof Error &&
    error.cause === undefined &&
    error.constructor === (inDurableTask ? HatchetError : Error)
  )
    return new HatchetRunFailedError(taskName, [message(error.message)]);

  return error;
}

/** A worker of the SDK's sends the JSON of `{ message, stack }`. */
function message(error: unknown): string {
  try {
    const parsed: unknown = JSON.parse(String(error));

    if (typeof parsed === 'object' && parsed !== null && 'message' in parsed)
      return String(parsed.message);
  } catch {
    // Not JSON: another SDK's, or Hatchet's own ("task timed out").
  }

  return String(error);
}
