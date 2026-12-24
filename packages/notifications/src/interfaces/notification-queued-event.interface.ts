import type { Notifiable } from '../notifications.types';

/** A channel's message went to the queue. */
export interface NotificationQueuedEvent {
  readonly type: 'queued';
  readonly id: string;
  readonly notification: string;
  readonly channel: string;
  readonly notifiable: Notifiable;
  readonly jobId: string | undefined;
}
