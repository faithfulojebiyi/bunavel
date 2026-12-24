import type { Notifiable } from '../notifications.types';

/** A channel failed to render, route, queue or deliver a notification. */
export interface NotificationFailedEvent {
  readonly type: 'failed';
  readonly id: string;
  readonly notification: string;
  readonly channel: string;
  /** The recipient; undefined when a queue worker tried it. */
  readonly notifiable: Notifiable | undefined;
  readonly error: unknown;
  readonly queued: boolean;
  readonly attempt: number;
  /** Whether a queue worker will try again. Always false outside the queue. */
  readonly willRetry: boolean;
}
