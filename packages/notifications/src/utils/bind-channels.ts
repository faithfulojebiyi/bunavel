import type { ChannelResolver } from '../interfaces/channel-resolver.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';

/** Each channel as one app uses it (its `bind()`), by name. */
export function bindChannels(
  channels: readonly NotificationChannel[],
  resolve: ChannelResolver,
): ReadonlyMap<string, NotificationChannel> {
  const bound = new Map<string, NotificationChannel>();

  for (const channel of channels) {
    const own = channel.bind ? channel.bind(resolve) : channel;

    if (own.name !== channel.name)
      throw new TypeError(
        `NotificationsModule: channel "${channel.name}" bound itself as "${own.name}"; bind() must keep the name`,
      );

    bound.set(channel.name, own);
  }

  return bound;
}
