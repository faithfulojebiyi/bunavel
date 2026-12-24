import type { Notifiable } from '../notifications.types';

/** A channel delivered a notification. */
export interface NotificationSentEvent {
  readonly type: 'sent';
  /** The notification's id. */
  readonly id: string;
  /** The notification's type. */
  readonly notification: string;
  readonly channel: string;
  /** The recipient; undefined when a queue worker delivered it. */
  readonly notifiable: Notifiable | undefined;
  readonly response: unknown;
  readonly queued: boolean;
  readonly attempt: number;
  readonly durationMs: number;
}
