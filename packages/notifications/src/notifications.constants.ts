import { InjectionToken } from '@bunavel/core';
import { version } from '../package.json' with { type: 'json' };
import type { NotificationQueueLink } from './interfaces/notification-queue-link.interface';
import type { NotificationsLogger } from './interfaces/notifications-logger.interface';
import type { ResolvedNotificationsOptions } from './interfaces/resolved-notifications-options.interface';

export const NOTIFICATIONS_OPTIONS = new InjectionToken<ResolvedNotificationsOptions>(
  'NOTIFICATIONS_OPTIONS',
);

/** @internal Token of the queue link NotificationService uses; provided by the queue module. */
export const NOTIFICATIONS_QUEUE = new InjectionToken<NotificationQueueLink>('NOTIFICATIONS_QUEUE');

/** Default queue name. */
export const DEFAULT_QUEUE = 'notifications';

/** Default per-channel timeout, in ms. */
export const DEFAULT_TIMEOUT = 30_000;

/** Default number of steps one send runs at once. */
export const DEFAULT_CONCURRENCY = 10;

/** The built-in channels: their `to<Channel>()` methods have no `toChannel()` fallback. */
export const BUILT_IN_CHANNELS: ReadonlySet<string> = new Set([
  'mail',
  'database',
  'slack',
  'webhook',
  'sms',
]);

/** Most bytes of a provider's response read and kept. */
export const MAX_RESPONSE_BYTES = 4096;

/** Longest notification type and notifiable type or id the database channel stores. */
export const MAX_NAME_LENGTH = 191;

/** Largest total attachment size of a queued email, in bytes: as `bunavel/mail`'s queue (1 MiB). */
export const DEFAULT_MAX_ATTACHMENT_BYTES = 1_048_576;

/** Default table of the database channel. */
export const DEFAULT_TABLE = 'bunavel_notifications';

/** `notifiableType` when a notifiable names none. */
export const DEFAULT_NOTIFIABLE_TYPE = 'default';

/** Prefix of the `node:diagnostics_channel` channels events go to. */
export const CHANNEL_PREFIX = 'bunavel:notifications:';

/** Prefix of the `@bunavel/events` event names. */
export const EVENT_PREFIX = 'notifications.';

/** Read from package.json; Bun inlines the value when bundling or compiling. */
export const USER_AGENT = `bunavel-notifications/${version}`;

export const defaultLogger: NotificationsLogger = {
  debug: (m) => console.debug(`[bunavel:notifications] ${m}`),
  warn: (m, e) =>
    e === undefined
      ? console.warn(`[bunavel:notifications] ${m}`)
      : console.warn(`[bunavel:notifications] ${m}`, e),
  error: (m, e) => console.error(`[bunavel:notifications] ${m}`, e),
};
