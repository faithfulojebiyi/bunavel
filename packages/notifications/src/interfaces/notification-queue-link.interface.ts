import type { NotificationJobData } from './notification-job-data.interface';
import type { NotificationJobOptions } from './notification-job-options.interface';

/** @internal How NotificationService reaches its queue, set by NotificationsModule. */
export interface NotificationQueueLink {
  readonly name: string;
  add(
    name: 'deliver',
    data: NotificationJobData,
    opts?: NotificationJobOptions,
  ): Promise<{ id?: string }>;
}
