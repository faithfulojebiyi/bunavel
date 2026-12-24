import type { DatabaseNotification } from '../interfaces/database-notification.interface';
import type { JsonObject } from '../notifications.types';

/** A notifications row, as the adapters return it, read into a DatabaseNotification. */
export function notificationFromRow(row: Record<string, unknown>): DatabaseNotification {
  const readAt = row.read_at;

  return {
    id: String(row.id),
    type: String(row.type),
    notifiableType: String(row.notifiable_type),
    notifiableId: String(row.notifiable_id),
    data: JSON.parse(String(row.data)) as JsonObject,
    readAt: readAt === null || readAt === undefined ? null : new Date(Number(readAt)),
    createdAt: new Date(Number(row.created_at)),
  };
}
