import { NotificationError } from './notification.error';

/** The database channel's table is missing or behind, and `migrate` is off, or migrating failed. */
export class NotificationSchemaError extends NotificationError {
  override name = 'NotificationSchemaError';
}
