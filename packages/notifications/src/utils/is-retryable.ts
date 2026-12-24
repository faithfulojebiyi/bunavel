import { NotificationChannelError } from '../errors/notification-channel.error';
import { NotificationNotStartedError } from '../errors/notification-not-started.error';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';

/**
 * Whether a queued delivery that failed with `error` deserves another attempt: the channel's
 * own `retryable()` when it has one. Otherwise a NotificationChannelError that isn't retryable
 * never is, one that surely wasn't sent (`delivery: 'not_sent'`) always is, and anything else
 * (an unknown outcome, a timeout, an abort, an error a channel threw as is) may have been
 * delivered, so it is retried only on an `idempotent` channel: at most once otherwise.
 */
export function isRetryable(channel: NotificationChannel, error: unknown): boolean {
  // Aborted before the attempt started: nothing went out, so another try is always safe.
  if (error instanceof NotificationNotStartedError) return true;

  if (channel.retryable) return channel.retryable(error);

  if (error instanceof NotificationChannelError) {
    if (!error.retryable) return false;

    if (error.delivery === 'not_sent') return true;
  }

  return channel.idempotent === true;
}
