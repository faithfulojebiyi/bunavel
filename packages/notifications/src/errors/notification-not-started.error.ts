import { NotificationError } from './notification.error';

/**
 * The send was aborted (its `signal`) while this step waited for a concurrency slot: it never
 * started, so nothing was rendered or sent. `cause` is the signal's reason.
 */
export class NotificationNotStartedError extends NotificationError {
  override name = 'NotificationNotStartedError';
  /** Always `'not_sent'`: the step never ran. */
  readonly delivery = 'not_sent' as const;

  constructor(reason: unknown) {
    super('aborted before it started: nothing was sent', { cause: reason });
  }
}
