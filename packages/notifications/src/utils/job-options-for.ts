import { NotificationError } from '../errors/notification.error';
import type { NotificationJobOptions } from '../interfaces/notification-job-options.interface';
import { jobIdPart } from './job-id-part';

/**
 * The options of one channel's job for one notifiable. A `jobId` is shared by every job of the
 * notification, so each gets its own: `<jobId>-<channel>-<notifiableKey>`, each part encoded by
 * jobIdPart(), so two different recipients or channels never share an id.
 */
export function jobOptionsFor(
  queue: boolean | NotificationJobOptions | undefined,
  channel: string,
  notifiableKey: string | undefined,
): NotificationJobOptions | undefined {
  if (typeof queue !== 'object') return undefined;

  if (queue.jobId === undefined) return queue;

  // send() refuses this before anything is queued; kept so no two jobs ever share an id.
  if (notifiableKey === undefined)
    throw new NotificationError('a queue jobId needs a notifiable with an id');

  return {
    ...queue,
    jobId: `${jobIdPart(String(queue.jobId))}-${jobIdPart(channel)}-${notifiableKey}`,
  };
}
