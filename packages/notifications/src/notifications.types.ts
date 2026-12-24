/**
 * Who a notification goes to: a user, a team, an `AnonymousNotifiable`... any object. Channels
 * find its address through `routeNotificationFor(channel, notification)` when it has one, else
 * through a property: `email` (mail), `phone` (sms), `id` and `notifiableType` (database).
 */
export type Notifiable = object;

/** The built-in channel names, plus any name a custom channel registers. */
export type ChannelName = 'mail' | 'database' | 'slack' | 'webhook' | 'sms' | (string & {});

/** A value that survives `JSON.stringify` and `JSON.parse` unchanged. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** A JSON object: what the database channel stores per notification. */
export type JsonObject = { readonly [key: string]: JsonValue };

/**
 * Whether a failed delivery may have reached the provider: `'not_sent'` it definitely didn't
 * (refused, connection refused), `'unknown'` it might have (a timeout or dropped connection after
 * the request went out, a 5xx).
 */
export type ChannelDelivery = 'not_sent' | 'unknown';

/** What happened on one channel: sent, queued for a worker, skipped (no message), or failed. */
export type ChannelStatus = 'sent' | 'queued' | 'skipped' | 'failed';
