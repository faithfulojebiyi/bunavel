import type { Notification } from '../notification';

/** The notification's `type`, else its class name. */
export function notificationType(notification: Notification): string {
  const type = notification.type ?? notification.constructor.name;

  return typeof type === 'string' && type !== '' ? type : 'Notification';
}
