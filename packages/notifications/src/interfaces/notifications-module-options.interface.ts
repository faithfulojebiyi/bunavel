import type { ModuleImport, Token } from '@bunavel/core';
import type { NotificationChannel } from './notification-channel.interface';
import type { NotificationEvent } from './notification-event.interface';
import type { NotificationQueueOptions } from './notification-queue-options.interface';
import type { NotificationsLogger } from './notifications-logger.interface';

/** The options a factory may return (`forRootAsync`). */
export interface NotificationsOptions {
  /** The channels notifications may use, each with a unique name. */
  channels: readonly NotificationChannel[];
  /**
   * Per channel and attempt, in ms: rendering, queueing and delivery together, counted from when
   * the attempt starts. Also bounds each `via()`. Default 30_000.
   */
  timeout?: number;
  /**
   * Most steps one `send()` runs at once: `via()` calls and channel attempts across all its
   * notifiables. The rest wait for a free slot. Default 10.
   */
  concurrency?: number;
  /** Called for every event; a throwing callback is logged, never fails a send. */
  onEvent?: (event: NotificationEvent) => void;
  logger?: NotificationsLogger;
}

export interface NotificationsModuleOptions extends NotificationsOptions {
  /**
   * Enable queued notifications through `@bunavel/queue` (needs `QueueModule.forRoot()` in the
   * app): registers the queue (default name `'notifications'`) and a processor that delivers
   * its jobs.
   */
  queue?: NotificationQueueOptions | true;
}

export interface NotificationsModuleAsyncOptions {
  /** Modules whose exports the factory needs. */
  imports?: ModuleImport[];
  inject?: Token[];
  useFactory: (...deps: never[]) => NotificationsOptions | Promise<NotificationsOptions>;
  /** Fixed here, not in the factory: the queue and its processor are registered before it runs. */
  queue?: NotificationQueueOptions | true;
}
