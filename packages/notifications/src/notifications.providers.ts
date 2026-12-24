import type { Provider, Token } from '@bunavel/core';
import { DatabaseNotifications } from './database-notifications.service';
import { NotificationEvents } from './events/notification-events';
import type { ResolvedNotificationsOptions } from './interfaces/resolved-notifications-options.interface';
import { NotificationService } from './notification.service';
import { NOTIFICATIONS_OPTIONS } from './notifications.constants';

/** What every app gets from NotificationsModule (`inject()` them anywhere: the module is global). */
export const NOTIFICATIONS_EXPORTS = [
  NotificationService,
  DatabaseNotifications,
  NotificationEvents,
  NOTIFICATIONS_OPTIONS,
] as const;

export function notificationsProviders(factory: {
  useFactory: (
    ...deps: never[]
  ) => ResolvedNotificationsOptions | Promise<ResolvedNotificationsOptions>;
  inject?: Token[];
}): Provider[] {
  return [
    { provide: NOTIFICATIONS_OPTIONS, ...factory },
    NotificationEvents,
    NotificationService,
    DatabaseNotifications,
  ];
}
