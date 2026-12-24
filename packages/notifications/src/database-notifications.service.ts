import { inject } from '@bunavel/core';
import { DatabaseChannel } from './channels/database.channel';
import { NotificationError } from './errors/notification.error';
import type { DatabaseNotification } from './interfaces/database-notification.interface';
import type { ListNotificationsOptions } from './interfaces/list-notifications-options.interface';
import { NotificationService } from './notification.service';
import type { Notifiable } from './notifications.types';
import type { SqlNotificationStore } from './store/sql-notification-store';
import { notifiableRef } from './utils/notifiable-ref';

/**
 * The in-app notifications the database channel stored, per notifiable: for a bell icon and its
 * list. A notifiable is found the way the channel wrote it: its database route, else its
 * `notifiableType` and `id`.
 *
 *   const unread = await this.inbox.list(user, { unread: true });
 *   await this.inbox.markRead(user, unread.map((n) => n.id));
 */
export class DatabaseNotifications {
  private readonly service = inject(NotificationService);

  /** The notifiable's notifications, newest first. */
  list(
    notifiable: Notifiable,
    options?: ListNotificationsOptions,
  ): Promise<DatabaseNotification[]> {
    return this.store().list(notifiableRef(notifiable), options);
  }

  /** One of the notifiable's notifications; undefined when it has none with that id. */
  get(notifiable: Notifiable, id: string): Promise<DatabaseNotification | undefined> {
    return this.store().get(notifiableRef(notifiable), id);
  }

  /** How many are unread. */
  unreadCount(notifiable: Notifiable): Promise<number> {
    return this.store().unreadCount(notifiableRef(notifiable));
  }

  /** Mark some as read. Resolves how many were unread before. */
  markRead(notifiable: Notifiable, ids: string | readonly string[]): Promise<number> {
    return this.store().markRead(notifiableRef(notifiable), ids);
  }

  /** Mark every unread one read. Resolves how many changed. */
  markAllRead(notifiable: Notifiable): Promise<number> {
    return this.store().markRead(notifiableRef(notifiable), undefined);
  }

  /** Mark some as unread again. Resolves how many were read before. */
  markUnread(notifiable: Notifiable, ids: string | readonly string[]): Promise<number> {
    return this.store().markUnread(notifiableRef(notifiable), ids);
  }

  /** Delete some. Resolves how many were deleted. */
  delete(notifiable: Notifiable, ids: string | readonly string[]): Promise<number> {
    return this.store().delete(notifiableRef(notifiable), ids);
  }

  /** Delete all of the notifiable's notifications. Resolves how many were deleted. */
  deleteAll(notifiable: Notifiable): Promise<number> {
    return this.store().delete(notifiableRef(notifiable));
  }

  /** The database channel's store. */
  store(): SqlNotificationStore {
    const channel = this.service.channel('database');
    const store = channel instanceof DatabaseChannel ? channel.store : undefined;

    if (!store)
      throw new NotificationError(
        'DatabaseNotifications needs the database channel: NotificationsModule.forRoot({ channels: [databaseChannel()] })',
      );

    return store;
  }
}
