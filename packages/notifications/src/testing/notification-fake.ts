import type { Class } from '@bunavel/core';
import type { FakedNotification } from '../interfaces/faked-notification.interface';
import type { NotificationResult } from '../interfaces/notification-result.interface';
import type { SendNotificationOptions } from '../interfaces/send-notification-options.interface';
import type { Notification } from '../notification';
import type { NotificationService } from '../notification.service';
import type { Notifiable } from '../notifications.types';
import { notificationType } from '../utils/notification-type';
import { renderFor } from '../utils/render-for';

/**
 * Stands in for NotificationService in tests: `send()` runs `via()` and renders each channel's
 * message, records it, and delivers nothing. Swap it in with the testing module:
 *
 *   const fake = new NotificationFake();
 *   const app = await Test.createTestingModule({ imports: [AppModule] })
 *     .overrideProvider(NotificationService).useValue(fake.asService())
 *     .compile();
 *   // ...
 *   expect(fake.sentOf(OrderShipped)).toHaveLength(1);
 */
export class NotificationFake {
  /** Everything sent, oldest first: one entry per notifiable. */
  readonly sent: FakedNotification[] = [];

  /** No channels: the fake renders with `to<Channel>()` methods and delivers nothing. */
  readonly channels: readonly string[] = [];

  /** The fake as the NotificationService it replaces, for `overrideProvider().useValue()`. */
  asService(): NotificationService {
    return this as unknown as NotificationService;
  }

  /** Always undefined: the fake has no channels. */
  channel(_name: string): undefined {
    return undefined;
  }

  async send<N extends Notifiable>(
    notifiables: N | readonly N[],
    notification: Notification<N>,
    options: SendNotificationOptions = {},
  ): Promise<NotificationResult[]> {
    const list = (Array.isArray(notifiables) ? notifiables : [notifiables]) as readonly N[];
    const type = notificationType(notification);
    const queued = options.queue ?? Boolean(notification.queue);

    return Promise.all(
      list.map(async (notifiable) => {
        const id = Bun.randomUUIDv7();
        const channels = [...new Set(await notification.via(notifiable))];
        const messages: Record<string, unknown> = {};

        for (const channel of channels)
          messages[channel] = await renderFor(channel, notification as Notification, notifiable);

        this.sent.push({
          id,
          type,
          notifiable,
          notification: notification as Notification,
          channels,
          messages,
          queued,
        });

        return {
          id,
          type,
          notifiable,
          channels: channels.map((channel) => ({
            channel,
            status:
              messages[channel] === undefined
                ? ('skipped' as const)
                : queued
                  ? ('queued' as const)
                  : ('sent' as const),
          })),
          ok: true,
        };
      }),
    );
  }

  /** The notifications of this class (or type name). */
  sentOf(kind: Class<Notification> | string): FakedNotification[] {
    return this.sent.filter((s) =>
      typeof kind === 'string' ? s.type === kind : s.notification instanceof kind,
    );
  }

  /** The notifications sent to this notifiable (the same object). */
  sentTo(notifiable: Notifiable): FakedNotification[] {
    return this.sent.filter((s) => s.notifiable === notifiable);
  }

  /** Forget everything sent. */
  clear(): void {
    this.sent.length = 0;
  }
}
