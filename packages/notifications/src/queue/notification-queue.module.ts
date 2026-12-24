import { inject, Module, type DynamicModule } from '@bunavel/core';
import { NotificationError } from '../errors/notification.error';
import type { NotificationJob } from '../interfaces/notification-job.interface';
import type { NotificationQueueLink } from '../interfaces/notification-queue-link.interface';
import type { QueueApi } from '../interfaces/queue-api.interface';
import type { ResolvedNotificationQueue } from '../interfaces/resolved-notification-queue.interface';
import { NotificationService } from '../notification.service';
import { NOTIFICATIONS_QUEUE } from '../notifications.constants';
import { errorMessage } from '../utils/error-message';
import { notificationJobSchema } from './notification-job.schema';

@Module({})
class NotificationQueueModule {}

/**
 * The queue part of NotificationsModule: registers the queue with QueueModule and a processor
 * that delivers its jobs, one channel per job. `@bunavel/queue` is imported only here, and only
 * when `queue` is set.
 */
export async function notificationQueueModule(
  options: ResolvedNotificationQueue,
): Promise<DynamicModule> {
  let q: QueueApi;

  try {
    // `as string`: TypeScript doesn't follow it into a package that may be missing its own
    // peers; Bun still bundles the literal.
    q = (await import('@bunavel/queue' as string)) as unknown as QueueApi;
  } catch (error) {
    throw new NotificationError(
      'NotificationsModule: `queue` needs bunavel/queue with bullmq and ioredis (bun add bullmq ioredis), ' +
        'plus QueueModule.forRoot() in your app',
      { cause: error },
    );
  }

  const { Processor, Process, QueueModule, UnrecoverableError, queueToken } = q;

  @Processor(options.name, options.processor)
  class NotificationQueueProcessor {
    private readonly notifications = inject(NotificationService);

    @Process('deliver')
    async deliver(job: NotificationJob, _token?: string, signal?: AbortSignal) {
      try {
        await this.notifications.deliverJob(job, signal);

        return { id: job.data.id, channel: job.data.channel };
      } catch (error) {
        // A refusal that won't change (a 4xx, no route, a channel that's gone) fails the job
        // now instead of spending its attempts.
        if (!this.notifications.retryable(job.data.channel, error))
          throw new UnrecoverableError(errorMessage(error));

        throw error;
      }
    }
  }

  const token = queueToken(options.name);

  return {
    module: NotificationQueueModule,
    imports: [
      QueueModule.registerQueue({
        name: options.name,
        jobs: { deliver: notificationJobSchema },
        ...(options.configKey === undefined ? {} : { configKey: options.configKey }),
        defaultJobOptions: options.defaultJobOptions,
      }),
    ],
    providers: [
      NotificationQueueProcessor,
      {
        provide: NOTIFICATIONS_QUEUE,
        inject: [token],
        useFactory: (queue: { add: NotificationQueueLink['add'] }): NotificationQueueLink => ({
          name: options.name,
          add: (name, data, opts) => queue.add(name, data, opts),
        }),
      },
    ],
    exports: [NOTIFICATIONS_QUEUE],
  };
}
