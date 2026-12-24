import { secretKey, standardHeaders } from '@bunavel/webhooks/signing';
import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelBuildContext } from '../interfaces/channel-build-context.interface';
import type { ChannelContext } from '../interfaces/channel-context.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { WebhookChannelOptions } from '../interfaces/webhook-channel-options.interface';
import type { WebhookDelivery } from '../interfaces/webhook-delivery.interface';
import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';
import { errorMessage } from '../utils/error-message';
import { routeFor } from '../utils/route-for';
import { SafeHttp } from '../utils/safe-http';

/**
 * A JSON POST to a URL: the notification's `toWebhook()` as `{ id, type, timestamp, data }`.
 * The URL must be https on a public address (see the destination options). With a `secret`,
 * requests are signed the Standard Webhooks way, so `bunavel/webhooks` (`scheme: 'standard'`)
 * and the Standard Webhooks libraries verify them.
 *
 * `webhook-id` is the notification's id on every attempt, so receivers drop a duplicate: a
 * queued webhook whose outcome is unknown (a timeout, a dropped connection, a 5xx) is retried.
 */
export class WebhookChannel implements NotificationChannel<WebhookDelivery> {
  readonly name = 'webhook';
  readonly idempotent = true;
  private readonly http: SafeHttp;

  constructor(private readonly options: WebhookChannelOptions = {}) {
    this.http = new SafeHttp(this.name, options);
  }

  async build(
    notification: Notification,
    notifiable: Notifiable,
    context: ChannelBuildContext,
  ): Promise<WebhookDelivery | undefined> {
    const message = await notification.toWebhook?.(notifiable);

    if (message === undefined) return undefined;

    const url = this.http.check(
      message.url ?? routeFor(notifiable, this.name, notification) ?? this.options.url,
      "URL (set it in toWebhook(), routeNotificationFor('webhook') or webhookChannel({ url }))",
    );
    let body: string;

    try {
      body = JSON.stringify({
        id: context.id,
        type: message.event ?? context.type,
        timestamp: new Date().toISOString(),
        data: message.data,
      });
    } catch (error) {
      throw new NotificationChannelError(this.name, `data is not JSON: ${errorMessage(error)}`, {
        retryable: false,
        cause: error,
      });
    }

    // Only the message's own headers: the channel's are added when it is sent.
    return { url, body, headers: { ...message.headers } };
  }

  deserialize(data: unknown): WebhookDelivery {
    const m = data as Partial<WebhookDelivery> | null;

    if (
      typeof m !== 'object' ||
      m === null ||
      typeof m.url !== 'string' ||
      typeof m.body !== 'string' ||
      typeof m.headers !== 'object'
    )
      throw new NotificationChannelError(this.name, 'the queued job holds no webhook', {
        retryable: false,
      });

    return m as WebhookDelivery;
  }

  async send(message: WebhookDelivery, context: ChannelContext): Promise<unknown> {
    const { secret } = this.options;
    const key = typeof secret === 'function' ? await secret(message.url) : secret;
    let signature: Record<string, string> = {};

    if (key !== undefined) {
      try {
        signature = standardHeaders(
          [secretKey(key)],
          context.id,
          Math.floor(Date.now() / 1000),
          message.body,
        );
      } catch (error) {
        throw new NotificationChannelError(this.name, `can't sign: ${errorMessage(error)}`, {
          retryable: false,
          cause: error,
        });
      }
    }

    const { status, body } = await this.http.post(message.url, context.id, context.type, {
      body: message.body,
      headers: {
        ...this.options.headers,
        ...message.headers,
        'content-type': 'application/json',
        ...signature,
      },
      signal: context.signal,
    });

    return { status, body };
  }
}

/** JSON webhooks, signed when given a `whsec_` secret. */
export function webhookChannel(options: WebhookChannelOptions = {}): WebhookChannel {
  return new WebhookChannel(options);
}
