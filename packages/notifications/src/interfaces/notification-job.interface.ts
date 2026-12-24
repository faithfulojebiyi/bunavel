import type { NotificationJobData } from './notification-job-data.interface';

/** The part of a BullMQ job the built-in processor reads. */
export interface NotificationJob {
  id?: string;
  data: NotificationJobData;
  attemptsMade: number;
  opts?: { attempts?: number };
}
