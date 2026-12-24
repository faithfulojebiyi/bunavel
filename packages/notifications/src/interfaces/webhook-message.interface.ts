import type { JsonValue } from '../notifications.types';

/**
 * A JSON webhook. The body is `{ id, type, timestamp, data }`: the notification's id, `event`
 * (default: the notification's type), when it was rendered (ISO 8601), and `data`.
 */
export interface WebhookMessage {
  data: JsonValue;
  /** The body's `type`. Default: the notification's type. */
  event?: string;
  /** The URL. Default: the notifiable's webhook route, then `webhookChannel({ url })`. */
  url?: string;
  /** Extra request headers. */
  headers?: Readonly<Record<string, string>>;
}
