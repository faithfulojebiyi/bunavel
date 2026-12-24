import { NotificationError } from '../errors/notification.error';
import type { AttemptRunner } from '../interfaces/attempt-runner.interface';
import type { Notification } from '../notification';
import type { Notifiable } from '../notifications.types';

/**
 * Each notifiable with the channels `via()` picked for it, duplicates dropped. Every channel must
 * be registered: an unknown name throws before anything is sent. Each `via()` runs through
 * `run`, so it shares the concurrency cap and the timeout.
 */
export async function planChannels<N extends Notifiable>(
  notifiables: readonly N[],
  notification: Notification<N>,
  type: string,
  registered: ReadonlyMap<string, unknown>,
  run: AttemptRunner,
): Promise<Array<{ notifiable: N; channels: string[] }>> {
  return Promise.all(
    notifiables.map(async (notifiable) => {
      if (typeof notifiable !== 'object' || notifiable === null)
        throw new NotificationError(
          `${type}: a notifiable must be an object, got ${String(notifiable)}`,
        );

      const picked: unknown = await run(async () => notification.via(notifiable));

      if (!Array.isArray(picked))
        throw new NotificationError(`${type}.via() must return an array of channel names`);

      const channels = [...new Set(picked as unknown[])].map((name) => {
        if (typeof name !== 'string' || !registered.has(name))
          throw new NotificationError(
            `${type}.via() picked channel ${JSON.stringify(name)}, which isn't registered ` +
              `(NotificationsModule channels: ${[...registered.keys()].join(', ') || 'none'})`,
          );

        return name;
      });

      return { notifiable, channels };
    }),
  );
}
