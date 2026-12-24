import type { NotificationJobOptions } from './notification-job-options.interface';

/** @internal Queue options with their defaults. */
export interface ResolvedNotificationQueue {
  name: string;
  configKey: string | undefined;
  defaultJobOptions: NotificationJobOptions;
  processor: Record<string, unknown>;
}
