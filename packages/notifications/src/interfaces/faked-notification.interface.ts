import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';

/** A notification `NotificationFake` recorded instead of sending: one per notifiable. */
export interface FakedNotification {
  readonly id: string;
  readonly type: string;
  readonly notifiable: Notifiable;
  readonly notification: Notification;
  /** The channels `via()` picked. */
  readonly channels: readonly string[];
  /** Each channel's rendered message (`toMail()`, `toSlack()`...), by channel. */
  readonly messages: Readonly<Record<string, unknown>>;
  /** Whether it would have been queued. */
  readonly queued: boolean;
}
