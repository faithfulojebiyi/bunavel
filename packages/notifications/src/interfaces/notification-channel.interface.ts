import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';
import type { ChannelBuildContext } from './channel-build-context.interface';
import type { ChannelContext } from './channel-context.interface';
import type { ChannelResolver } from './channel-resolver.interface';

/**
 * A way to deliver notifications. The built-in ones are `mailChannel()`, `databaseChannel()`,
 * `slackChannel()`, `webhookChannel()` and `smsChannel()`; register your own the same way:
 *
 *   const push: NotificationChannel<PushMessage> = {
 *     name: 'push',
 *     async send(message, { signal }) {
 *       const res = await fetch(PUSH_URL, { method: 'POST', body: JSON.stringify(message), signal });
 *       if (!res.ok) throw new NotificationChannelError('push', `HTTP ${res.status}`, { status: res.status });
 *     },
 *   };
 *
 * Notifications then list `'push'` in `via()` and render it in a `toPush()` method.
 */
export interface NotificationChannel<M = unknown> {
  /** The name `via()` uses. Unique within the module. */
  readonly name: string;

  /**
   * Whether delivering the same message twice is harmless (the receiver deduplicates, or the
   * write is idempotent). A queued job whose outcome is unknown (a timeout, a dropped
   * connection) is retried only then. Default false: at most once.
   */
  readonly idempotent?: boolean;

  /**
   * Called once per app as NotificationService is built: return the channel to use in that app,
   * with the providers it needs (`resolve(Mailer)`). Default: the channel itself.
   */
  bind?(resolve: ChannelResolver): NotificationChannel<M>;

  /**
   * The message for one notifiable, its destination included; undefined skips the channel.
   * Default: the notification's `to<Name>()` method (`toPush()` for `push`), else
   * `toChannel(name, notifiable)`. The context's signal aborts at the attempt's timeout.
   */
  build?(
    notification: Notification,
    notifiable: Notifiable,
    context: ChannelBuildContext,
  ): M | undefined | Promise<M | undefined>;

  /** The message as plain JSON, for a queued job. Default: the message itself. */
  serialize?(message: M): unknown;

  /** A queued job's message back, checked: throw if it isn't one. Default: as is. */
  deserialize?(data: unknown): M;

  /** Deliver one message. Reject when it failed; the value it resolves is the outcome's `response`. */
  send(message: M, context: ChannelContext): Promise<unknown>;

  /**
   * Whether a queued job that failed with `error` is worth another attempt. Default: never for
   * a `NotificationChannelError` with `retryable: false`, always for one with
   * `delivery: 'not_sent'`, and for anything else only when the channel is `idempotent`.
   */
  retryable?(error: unknown): boolean;

  /** Run at boot (create tables, check credentials). A failure fails the boot. */
  init?(): Promise<void>;

  /** Run on shutdown. */
  close?(): Promise<void>;
}
