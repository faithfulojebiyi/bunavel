import type { NotificationJobOptions } from './notification-job-options.interface';

export interface NotificationQueueOptions {
  /** Queue name. Default `'notifications'`. */
  name?: string;
  /** `QueueModule.forRoot({ configKey })` config to use. Default: the default config. */
  configKey?: string;
  /**
   * Default options of notification jobs, merged over these defaults: `attempts: 5`,
   * exponential backoff from 30 s, `removeOnComplete: { count: 1000 }`,
   * `removeOnFail: { count: 5000 }`.
   */
  defaultJobOptions?: NotificationJobOptions;
  /** BullMQ worker options of the built-in processor (`concurrency`, `limiter`...). */
  processor?: Record<string, unknown>;
}
