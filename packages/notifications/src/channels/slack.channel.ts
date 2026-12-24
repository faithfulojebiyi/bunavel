import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelContext } from '../interfaces/channel-context.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { SlackChannelOptions } from '../interfaces/slack-channel-options.interface';
import type { SlackDelivery } from '../interfaces/slack-delivery.interface';
import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';
import { routeFor } from '../utils/route-for';
import { SafeHttp } from '../utils/safe-http';

/**
 * Slack through an incoming webhook: the notification's `toSlack()` POSTed as JSON (`text`,
 * `blocks`, `thread_ts`). The URL comes from the message, the notifiable's slack route, or
 * `webhookUrl`, and must be https on a public address (see the destination options). Slack
 * answers 200 `ok`; its error strings (`invalid_payload`, `no_service`...) become the code.
 *
 * Slack can't deduplicate, so a queued message whose outcome is unknown (a timeout, a dropped
 * connection, a 5xx) is not retried: at most once.
 */
export class SlackChannel implements NotificationChannel<SlackDelivery> {
  readonly name = 'slack';
  readonly idempotent = false;
  private readonly http: SafeHttp;

  constructor(private readonly options: SlackChannelOptions = {}) {
    this.http = new SafeHttp(this.name, options);
  }

  async build(
    notification: Notification,
    notifiable: Notifiable,
  ): Promise<SlackDelivery | undefined> {
    const message = await notification.toSlack?.(notifiable);

    if (message === undefined) return undefined;

    if (typeof message.text !== 'string' || message.text === '')
      throw new NotificationChannelError(this.name, 'toSlack() must return a message with text', {
        retryable: false,
      });

    const url = this.http.check(
      message.webhookUrl ??
        routeFor(notifiable, this.name, notification) ??
        this.options.webhookUrl,
      "webhook URL (set it in toSlack(), routeNotificationFor('slack') or slackChannel({ webhookUrl }))",
    );

    return { ...message, webhookUrl: url };
  }

  deserialize(data: unknown): SlackDelivery {
    const m = data as Partial<SlackDelivery> | null;

    if (
      typeof m !== 'object' ||
      m === null ||
      typeof m.text !== 'string' ||
      typeof m.webhookUrl !== 'string'
    )
      throw new NotificationChannelError(this.name, 'the queued job holds no Slack message', {
        retryable: false,
      });

    return m as SlackDelivery;
  }

  async send(message: SlackDelivery, context: ChannelContext): Promise<unknown> {
    const payload = {
      ...message.extra,
      text: message.text,
      ...(message.blocks === undefined ? {} : { blocks: message.blocks }),
      ...(message.threadTs === undefined ? {} : { thread_ts: message.threadTs }),
    };
    const { body } = await this.http.post(message.webhookUrl, context.id, context.type, {
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
      signal: context.signal,
      // Slack's body is the error string alone (`invalid_payload`): the code, said once.
      describe: (b) => (typeof b === 'string' ? { code: b, message: '' } : {}),
    });

    return body;
  }
}

/** Slack through incoming webhooks. */
export function slackChannel(options: SlackChannelOptions = {}): SlackChannel {
  return new SlackChannel(options);
}
