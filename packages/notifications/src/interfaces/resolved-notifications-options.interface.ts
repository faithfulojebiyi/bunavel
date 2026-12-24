import type { NotificationChannel } from './notification-channel.interface';
import type { NotificationEvent } from './notification-event.interface';
import type { NotificationsLogger } from './notifications-logger.interface';

/** @internal The module's options, checked and with their defaults. */
export interface ResolvedNotificationsOptions {
  readonly channels: readonly NotificationChannel[];
  readonly timeout: number;
  readonly concurrency: number;
  readonly onEvent: ((event: NotificationEvent) => void) | undefined;
  readonly logger: NotificationsLogger;
}
