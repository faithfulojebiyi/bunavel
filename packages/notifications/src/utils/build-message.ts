import type { ChannelBuildContext } from '../interfaces/channel-build-context.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';
import { renderFor } from './render-for';

/** A channel's message for one notifiable: its `build()`, else the default render. */
export async function buildMessage(
  channel: NotificationChannel,
  notification: Notification,
  notifiable: Notifiable,
  context: ChannelBuildContext,
): Promise<unknown> {
  return channel.build
    ? channel.build(notification, notifiable, context)
    : renderFor(channel.name, notification, notifiable);
}
