import type { StandardSchemaV1 } from '@bunavel/core';
import type { NotificationJobData } from '../interfaces/notification-job-data.interface';

/** Validates job data in the worker, so a malformed job fails at once (no retries). */
export const notificationJobSchema: StandardSchemaV1<NotificationJobData> = {
  '~standard': {
    version: 1,
    vendor: 'bunavel-notifications',
    validate(value) {
      const data = value as Partial<NotificationJobData> | null;

      if (typeof data !== 'object' || data === null || data.v !== 1)
        return {
          issues: [{ message: 'not a bunavel/notifications job (expected { v: 1, ... })' }],
        };

      for (const key of ['id', 'type', 'channel'] as const)
        if (typeof data[key] !== 'string' || data[key] === '')
          return { issues: [{ message: `${key}: a non-empty string`, path: [key] }] };

      if (data.message === undefined)
        return { issues: [{ message: 'message: missing', path: ['message'] }] };

      return { value: data as NotificationJobData };
    },
  },
};
