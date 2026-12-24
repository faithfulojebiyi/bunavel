import type { NotificationsOptions } from '../interfaces/notifications-module-options.interface';
import type { ResolvedNotificationsOptions } from '../interfaces/resolved-notifications-options.interface';
import { DEFAULT_CONCURRENCY, DEFAULT_TIMEOUT, defaultLogger } from '../notifications.constants';
import { channelNameProblem } from './check-channel-name';

/** The module's options checked, with their defaults; a TypeError names what's wrong. */
export function resolveOptions(
  options: NotificationsOptions,
  where = 'NotificationsModule',
): ResolvedNotificationsOptions {
  if (typeof options !== 'object' || options === null)
    throw new TypeError(`${where}: options are required ({ channels: [...] })`);

  const {
    channels,
    timeout = DEFAULT_TIMEOUT,
    concurrency = DEFAULT_CONCURRENCY,
    onEvent,
    logger = defaultLogger,
  } = options;

  if (!Array.isArray(channels))
    throw new TypeError(`${where}: channels must be an array of notification channels`);

  const names = new Set<string>();

  for (const channel of channels as readonly unknown[]) {
    const c = channel as { name?: unknown; send?: unknown } | null;

    if (typeof c !== 'object' || c === null || typeof c.send !== 'function')
      throw new TypeError(`${where}: every channel needs a name and a send() method`);

    if (typeof c.name !== 'string' || c.name === '')
      throw new TypeError(`${where}: a channel's name must be a non-empty string`);

    const problem = channelNameProblem(c.name);

    if (problem) throw new TypeError(`${where}: "${c.name}" can't be a channel name: ${problem}`);

    if (names.has(c.name)) throw new TypeError(`${where}: two channels are named "${c.name}"`);

    names.add(c.name);
  }

  if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0)
    throw new TypeError(`${where}: timeout must be a number of ms > 0, got ${String(timeout)}`);

  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    throw new TypeError(
      `${where}: concurrency must be an integer >= 1, got ${String(concurrency)}`,
    );

  if (onEvent !== undefined && typeof onEvent !== 'function')
    throw new TypeError(`${where}: onEvent must be a function`);

  return { channels, timeout, concurrency, onEvent, logger };
}
