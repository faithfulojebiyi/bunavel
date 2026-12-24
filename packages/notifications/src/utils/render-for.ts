import type { Notification } from '../notification';
import { BUILT_IN_CHANNELS } from '../notifications.constants';
import type { Notifiable } from '../notifications.types';
import { renderMethod } from './render-method';

/**
 * A channel's message, the default way: the notification's own `to<Channel>()` method, else
 * (custom channels only) its `toChannel(channel, notifiable)`; undefined when it has neither.
 * Methods every object has (`toString`...) never count: channel names that would reach them are
 * refused when the module is set up.
 */
export async function renderFor(
  channel: string,
  notification: Notification,
  notifiable: Notifiable,
): Promise<unknown> {
  const name = renderMethod(channel);
  const method = (notification as unknown as Record<string, unknown>)[name];

  if (
    typeof method === 'function' &&
    method !== (Object.prototype as Record<string, unknown>)[name]
  )
    return (await method.call(notification, notifiable)) ?? undefined;

  if (!BUILT_IN_CHANNELS.has(channel) && typeof notification.toChannel === 'function')
    return (await notification.toChannel(channel, notifiable)) ?? undefined;

  return undefined;
}
