import type { NotificationResult } from '../interfaces/notification-result.interface';
import { NotificationError } from './notification.error';

/**
 * At least one channel failed, with `send(..., { throwOnFailure: true })`. Every channel had its
 * try first: `results` holds each notifiable's outcomes, the deliveries that worked included.
 */
export class NotificationFailedError extends NotificationError {
  override name = 'NotificationFailedError';

  constructor(readonly results: readonly NotificationResult[]) {
    const failed = results.flatMap((r) =>
      r.channels.filter((c) => c.status === 'failed').map((c) => ({ id: r.id, ...c })),
    );
    const first = failed[0];
    const reason = first?.error instanceof Error ? first.error.message : String(first?.error);

    super(
      `Notification failed on ${failed.length} channel${failed.length === 1 ? '' : 's'}` +
        `${first ? ` (first: ${first.channel}: ${reason})` : ''}`,
      first ? { cause: first.error } : undefined,
    );
  }
}
