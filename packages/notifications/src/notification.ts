import type { MailNotification } from './interfaces/mail-notification.interface';
import type { Maybe } from './interfaces/maybe.interface';
import type { NotificationJobOptions } from './interfaces/notification-job-options.interface';
import type { SlackMessage } from './interfaces/slack-message.interface';
import type { SmsMessage } from './interfaces/sms-message.interface';
import type { WebhookMessage } from './interfaces/webhook-message.interface';
import type { ChannelName, JsonObject, Notifiable } from './notifications.types';

/**
 * Something to tell a notifiable. `via()` picks the channels for that recipient, and a
 * `to<Channel>()` method renders the message of each: `toMail()`, `toDatabase()`, `toSlack()`,
 * `toWebhook()`, `toSms()`, or `toPush()` for a custom channel named `push`. A method that
 * returns undefined skips its channel for that recipient.
 *
 *   class OrderShipped extends Notification<User> {
 *     constructor(private readonly order: Order) { super(); }
 *     via(user: User) { return user.prefersSms ? ['sms', 'database'] : ['mail', 'database']; }
 *     toMail() { return { subject: 'Your order shipped', text: `Order ${this.order.id} is on its way.` }; }
 *     toSms() { return `Order ${this.order.id} shipped.`; }
 *     toDatabase() { return { orderId: this.order.id }; }
 *   }
 */
export abstract class Notification<N extends Notifiable = Notifiable> {
  /**
   * The notification's name in database rows, webhook bodies and events. Default: the class
   * name. Set it when the code is bundled with minified names, or to keep rows stable across a
   * rename.
   */
  type?: string;

  /**
   * Deliver through the queue (`NotificationsModule.forRoot({ queue })`) instead of now: each
   * channel's message is rendered at send time and delivered by a worker, one job per channel.
   * Job options here apply to every job of this notification; a `jobId` gets the channel and
   * notifiable appended, so each job keeps its own.
   */
  queue?: boolean | NotificationJobOptions;

  /** The channels to use for this recipient, by name. */
  abstract via(notifiable: N): readonly ChannelName[] | Promise<readonly ChannelName[]>;

  /** The email. `to` defaults to the notifiable's mail route or `email`. */
  toMail?(notifiable: N): Maybe<MailNotification>;

  /** The data of the in-app notification row, as JSON. */
  toDatabase?(notifiable: N): Maybe<JsonObject>;

  /** The Slack message. The webhook URL defaults to the notifiable's slack route, then the channel's. */
  toSlack?(notifiable: N): Maybe<SlackMessage>;

  /** The JSON webhook. The URL defaults to the notifiable's webhook route, then the channel's. */
  toWebhook?(notifiable: N): Maybe<WebhookMessage>;

  /** The text message, or its body alone. `to` defaults to the notifiable's sms route or `phone`. */
  toSms?(notifiable: N): Maybe<SmsMessage | string>;

  /**
   * The message of a custom channel with no `to<Channel>()` method of its own. Built-in
   * channels (`mail`, `database`, `slack`, `webhook`, `sms`) read only their own method.
   */
  toChannel?(channel: string, notifiable: N): unknown;
}
