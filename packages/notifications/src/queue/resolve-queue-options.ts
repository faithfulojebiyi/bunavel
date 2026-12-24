import type { NotificationQueueOptions } from '../interfaces/notification-queue-options.interface';
import type { ResolvedNotificationQueue } from '../interfaces/resolved-notification-queue.interface';
import { DEFAULT_QUEUE } from '../notifications.constants';

export function resolveQueueOptions(
  options: NotificationQueueOptions | true,
): ResolvedNotificationQueue {
  const o: NotificationQueueOptions = options === true ? {} : options;

  if (typeof o !== 'object' || o === null)
    throw new TypeError('NotificationsModule: queue must be an object (e.g. queue: {}) or true');

  const name = o.name ?? DEFAULT_QUEUE;

  if (typeof name !== 'string' || name === '' || name.includes(':'))
    throw new TypeError(
      `NotificationsModule: queue.name must be a non-empty string without ':', got ${String(name)}`,
    );

  return {
    name,
    configKey: o.configKey,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 5000 },
      ...o.defaultJobOptions,
    },
    processor: { ...o.processor },
  };
}
