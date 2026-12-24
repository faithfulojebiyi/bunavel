/** Base class of every error `@bunavel/notifications` throws. */
export class NotificationError extends Error {
  override name = 'NotificationError';
}
