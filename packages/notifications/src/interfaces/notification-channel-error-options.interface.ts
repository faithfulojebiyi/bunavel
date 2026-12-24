import type { ChannelDelivery } from '../notifications.types';

export interface NotificationChannelErrorOptions {
  /** The HTTP status of the provider's answer, when there was one. */
  status?: number;
  /** The provider's error code (`invalid_payload`, `21211`...). */
  code?: string;
  /** Whether another attempt could succeed. Default true. A queued job isn't retried when false. */
  retryable?: boolean;
  /**
   * Whether the provider may have it anyway: `'unknown'` after a timeout, a dropped connection or
   * a 5xx once the request was sent. Default `'not_sent'`. A queued job is retried after an
   * unknown outcome only on an `idempotent` channel, so it can't arrive twice.
   */
  delivery?: ChannelDelivery;
  /** The provider's answer, parsed when it was JSON. */
  response?: unknown;
  cause?: unknown;
}
