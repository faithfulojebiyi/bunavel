import type { NotificationChannelErrorOptions } from '../interfaces/notification-channel-error-options.interface';
import type { ChannelDelivery } from '../notifications.types';
import { NotificationError } from './notification.error';

/**
 * A channel could not deliver: the provider refused (an HTTP error), the request failed, or the
 * notifiable has no route for the channel. Channels you write throw it too.
 */
export class NotificationChannelError extends NotificationError {
  override name = 'NotificationChannelError';
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly retryable: boolean;
  /** `'unknown'` when the provider may have it despite the failure. */
  readonly delivery: ChannelDelivery;
  readonly response: unknown;

  constructor(
    readonly channel: string,
    message: string,
    options: NotificationChannelErrorOptions = {},
  ) {
    super(
      `${channel}: ${message}`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? true;
    this.delivery = options.delivery ?? 'not_sent';
    this.response = options.response;
  }
}
