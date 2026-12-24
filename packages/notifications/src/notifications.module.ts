import { Module, type DynamicModule, type ModuleImport, type Token } from '@bunavel/core';
import type {
  NotificationsModuleAsyncOptions,
  NotificationsModuleOptions,
  NotificationsOptions,
} from './interfaces/notifications-module-options.interface';
import type { ResolvedNotificationQueue } from './interfaces/resolved-notification-queue.interface';
import type { ResolvedNotificationsOptions } from './interfaces/resolved-notifications-options.interface';
import { NOTIFICATIONS_EXPORTS, notificationsProviders } from './notifications.providers';
import { notificationQueueModule } from './queue/notification-queue.module';
import { resolveQueueOptions } from './queue/resolve-queue-options';
import { resolveOptions } from './utils/resolve-options';

/**
 * Notifications for the whole app: `inject(NotificationService)` anywhere.
 *
 *   NotificationsModule.forRoot({
 *     channels: [mailChannel(), databaseChannel(), slackChannel({ webhookUrl })],
 *   })
 */
@Module({})
export class NotificationsModule {
  static forRoot(options: NotificationsModuleOptions): DynamicModule {
    const { queue, ...rest } = options ?? ({} as NotificationsModuleOptions);
    // Validated now, so a bad option fails where forRoot() is called.
    const resolved = resolveOptions(rest, 'NotificationsModule.forRoot()');

    return NotificationsModule.build(
      { useFactory: () => resolved },
      queue === undefined ? undefined : resolveQueueOptions(queue),
    );
  }

  static forRootAsync(options: NotificationsModuleAsyncOptions): DynamicModule {
    if (typeof options?.useFactory !== 'function')
      throw new TypeError('NotificationsModule.forRootAsync(): useFactory is required');

    const factory = options.useFactory as (
      ...deps: unknown[]
    ) => NotificationsOptions | Promise<NotificationsOptions>;
    const module = NotificationsModule.build(
      {
        inject: options.inject,
        useFactory: async (...deps: unknown[]) =>
          resolveOptions(await factory(...deps), 'NotificationsModule.forRootAsync()'),
      },
      options.queue === undefined ? undefined : resolveQueueOptions(options.queue),
    );

    return { ...module, imports: [...(options.imports ?? []), ...(module.imports ?? [])] };
  }

  private static build(
    factory: {
      useFactory: (
        ...deps: never[]
      ) => ResolvedNotificationsOptions | Promise<ResolvedNotificationsOptions>;
      inject?: Token[];
    },
    queue: ResolvedNotificationQueue | undefined,
  ): DynamicModule {
    const imports: ModuleImport[] = [];

    if (queue) {
      const loading = notificationQueueModule(queue);

      // Awaited when the app scans its modules; until then, don't report it as unhandled.
      loading.catch(() => {});
      imports.push(loading);
    }

    return {
      module: NotificationsModule,
      global: true,
      imports,
      providers: notificationsProviders(factory),
      exports: [...NOTIFICATIONS_EXPORTS],
    };
  }
}
