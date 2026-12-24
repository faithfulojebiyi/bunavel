import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelContext } from '../interfaces/channel-context.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { SmsChannelOptions } from '../interfaces/sms-channel-options.interface';
import type { SmsDelivery } from '../interfaces/sms-delivery.interface';
import type { SmsProvider } from '../interfaces/sms-provider.interface';
import type { SmsResult } from '../interfaces/sms-result.interface';
import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';
import { routeFor } from '../utils/route-for';
import { stringProperty } from '../utils/string-property';

/**
 * Text messages through an `SmsProvider` (`twilio()` built in): the notification's `toSms()`,
 * a message or just its body. `to` comes from the message, the notifiable's sms route, or its
 * `phone`.
 */
export class SmsChannel implements NotificationChannel<SmsDelivery> {
  readonly name = 'sms';
  /** No provider deduplicates: a message whose outcome is unknown is not retried. */
  readonly idempotent = false;
  readonly provider: SmsProvider;

  constructor(options: SmsChannelOptions) {
    const provider = (options as Partial<SmsChannelOptions> | undefined)?.provider;

    if (typeof provider?.send !== 'function' || typeof provider.name !== 'string')
      throw new TypeError(
        'smsChannel(): provider is required, e.g. smsChannel({ provider: twilio({ ... }) })',
      );

    this.provider = provider;
  }

  async build(
    notification: Notification,
    notifiable: Notifiable,
  ): Promise<SmsDelivery | undefined> {
    const rendered = await notification.toSms?.(notifiable);

    if (rendered === undefined) return undefined;

    const message = typeof rendered === 'string' ? { body: rendered } : rendered;

    if (typeof message.body !== 'string' || message.body === '')
      throw new NotificationChannelError(this.name, 'toSms() must return a body', {
        retryable: false,
      });

    const route = routeFor(notifiable, this.name, notification);
    const to =
      message.to ??
      (typeof route === 'string' ? route : undefined) ??
      stringProperty(notifiable, 'phone');

    if (to === undefined || to === '')
      throw new NotificationChannelError(
        this.name,
        "no recipient: give the notifiable a phone or a routeNotificationFor('sms'), or set to in toSms()",
        { retryable: false },
      );

    return {
      to,
      body: message.body,
      ...(message.from === undefined ? {} : { from: message.from }),
    };
  }

  deserialize(data: unknown): SmsDelivery {
    const m = data as Partial<SmsDelivery> | null;

    if (
      typeof m !== 'object' ||
      m === null ||
      typeof m.to !== 'string' ||
      typeof m.body !== 'string'
    )
      throw new NotificationChannelError(this.name, 'the queued job holds no text message', {
        retryable: false,
      });

    return m as SmsDelivery;
  }

  send(message: SmsDelivery, context: ChannelContext): Promise<SmsResult> {
    return this.provider.send(message, {
      signal: context.signal,
      idempotencyKey: `notification-${context.id}`,
    });
  }
}

/** Text messages through a provider: `smsChannel({ provider: twilio({ ... }) })`. */
export function smsChannel(options: SmsChannelOptions): SmsChannel {
  return new SmsChannel(options);
}
