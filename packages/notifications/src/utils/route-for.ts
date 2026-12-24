import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';

/**
 * Where `channel` reaches `notifiable`, from its `routeNotificationFor()`; undefined when it has
 * no such method or returns null or undefined.
 */
export function routeFor(
  notifiable: Notifiable,
  channel: string,
  notification: Notification | undefined,
): unknown {
  const route = (notifiable as { routeNotificationFor?: unknown }).routeNotificationFor;

  if (typeof route !== 'function') return undefined;

  const value: unknown = route.call(notifiable, channel, notification);

  return value ?? undefined;
}
