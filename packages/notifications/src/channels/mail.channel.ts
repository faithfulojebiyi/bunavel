import {
  Mailer,
  MailSendError,
  MailValidationError,
  type MailMessage,
  type Recipients,
  type SendResult,
} from '@bunavel/mail';
import { NotificationError } from '../errors/notification.error';
import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelContext } from '../interfaces/channel-context.interface';
import type { ChannelResolver } from '../interfaces/channel-resolver.interface';
import type { MailChannelOptions } from '../interfaces/mail-channel-options.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { Notification } from '../notification';
import { DEFAULT_MAX_ATTACHMENT_BYTES } from '../notifications.constants';
import type { Notifiable } from '../notifications.types';
import { routeFor } from '../utils/route-for';
import { stringProperty } from '../utils/string-property';
import { toPlainMail } from '../utils/to-plain-mail';

/**
 * Email through `bunavel/mail`: the notification's `toMail()` sent with the app's Mailer, with
 * its retries, fallback and idempotency keys. `to` defaults to the notifiable's mail route, then
 * its `email`. Queued, the message is rendered (React templates included) when it is sent, and
 * the job holds the final html and text, with attachments up to `maxAttachmentBytes`.
 *
 * A queued attempt that may have been delivered (a timeout, an abort, an unknown outcome) is
 * retried only when every transport deduplicates by idempotency key (Resend), or with the
 * Mailer's `retryUnknown`: at most once otherwise.
 */
export class MailChannel implements NotificationChannel<MailMessage> {
  readonly name = 'mail';
  private readonly maxAttachmentBytes: number;

  constructor(private readonly options: MailChannelOptions = {}) {
    const max = options.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;

    if (typeof max !== 'number' || Number.isNaN(max) || max < 0)
      throw new TypeError(
        `mailChannel(): maxAttachmentBytes must be a number >= 0, got ${String(max)}`,
      );

    this.maxAttachmentBytes = max;
  }

  /** Whether sending the same message twice is harmless: every transport deduplicates. */
  get idempotent(): boolean {
    const mailer = this.options.mailer;

    return (
      mailer !== undefined && (mailer.retryUnknown || mailer.transports.every((t) => t.idempotent))
    );
  }

  bind(resolve: ChannelResolver): MailChannel {
    if (this.options.mailer) return this;

    const mailer = resolve(Mailer);

    if (!mailer)
      throw new NotificationError(
        'the mail channel needs a Mailer: import MailModule.forRoot(), or pass mailChannel({ mailer })',
      );

    return new MailChannel({ ...this.options, mailer });
  }

  async build(
    notification: Notification,
    notifiable: Notifiable,
  ): Promise<MailMessage | undefined> {
    const message = await notification.toMail?.(notifiable);

    if (message === undefined) return undefined;

    const to =
      message.to ??
      (routeFor(notifiable, this.name, notification) as Recipients | undefined) ??
      stringProperty(notifiable, 'email');

    if (to === undefined)
      throw new NotificationChannelError(
        this.name,
        "no recipient: give the notifiable an email or a routeNotificationFor('mail'), or set to in toMail()",
        { retryable: false },
      );

    return { ...message, to };
  }

  async serialize(message: MailMessage): Promise<MailMessage> {
    const prepared = await this.mailerOrThrow().prepare(message);
    const total = prepared.attachments.reduce((n, a) => n + a.content.byteLength, 0);

    if (total > this.maxAttachmentBytes)
      throw new NotificationChannelError(
        this.name,
        `attachments: ${total} bytes is over the ${this.maxAttachmentBytes}-byte limit for queued mail ` +
          '(mailChannel({ maxAttachmentBytes })). Store large files and link to them, or send it now',
        { retryable: false },
      );

    return toPlainMail(prepared);
  }

  deserialize(data: unknown): MailMessage {
    const m = data as Partial<MailMessage> | null;

    if (typeof m !== 'object' || m === null || typeof m.subject !== 'string' || m.to === undefined)
      throw new NotificationChannelError(this.name, 'the queued job holds no mail message', {
        retryable: false,
      });

    return m as MailMessage;
  }

  send(message: MailMessage, context: ChannelContext): Promise<SendResult> {
    // One key per notification: a queued retry isn't delivered twice where the provider
    // deduplicates (Resend).
    return this.mailerOrThrow().send(message, {
      signal: context.signal,
      idempotencyKey: `notification-${context.id}`,
    });
  }

  retryable(error: unknown): boolean {
    if (error instanceof MailValidationError) return false;

    // The Mailer already knows: a 4xx is permanent, and an unknown outcome on a transport
    // without idempotency keys isn't retry-safe.
    if (error instanceof MailSendError) return !error.permanent && error.retrySafe;

    if (
      error instanceof NotificationChannelError &&
      (!error.retryable || error.delivery === 'not_sent')
    )
      return error.retryable;

    // Timed out or aborted mid-request: the provider may have it.
    return this.idempotent;
  }

  private mailerOrThrow(): Mailer {
    const mailer = this.options.mailer;

    if (!mailer)
      throw new NotificationError(
        'the mail channel is not bound to an app: register it in NotificationsModule',
      );

    return mailer;
  }
}

/** Email through `bunavel/mail` (MailModule's Mailer unless `mailer` is given). */
export function mailChannel(options: MailChannelOptions = {}): MailChannel {
  return new MailChannel(options);
}
