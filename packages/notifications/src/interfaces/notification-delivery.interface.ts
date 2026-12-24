import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';

/** @internal One notifiable's part of a send. */
export interface NotificationDelivery {
  readonly id: string;
  readonly type: string;
  readonly notifiable: Notifiable;
  readonly notification: Notification;
}
