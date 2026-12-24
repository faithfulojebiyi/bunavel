import type { Notification } from '../notification';

/**
 * A notifiable that says where each channel reaches it. Return undefined to fall back to the
 * channel's default (`email`, `phone`, the channel's URL...). `notification` is undefined when
 * `DatabaseNotifications` looks up whose rows to read.
 *
 *   routeNotificationFor(channel: string) {
 *     if (channel === 'slack') return this.team.slackWebhookUrl;
 *     if (channel === 'database') return { type: 'team', id: this.team.id };
 *   }
 */
export interface RoutableNotifiable {
  routeNotificationFor(channel: string, notification?: Notification): unknown;
}
