import type { JsonObject } from '../notifications.types';

/** An in-app notification, as `DatabaseNotifications` reads it. */
export interface DatabaseNotification {
  /** A UUIDv7: ids sort by creation time. */
  readonly id: string;
  /** The notification's type (its class name by default). */
  readonly type: string;
  readonly notifiableType: string;
  readonly notifiableId: string;
  readonly data: JsonObject;
  /** When it was marked read; null while unread. */
  readonly readAt: Date | null;
  readonly createdAt: Date;
}
