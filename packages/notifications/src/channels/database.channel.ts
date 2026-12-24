import { SqlModule } from '@bunavel/sql';
import { resolveSqlClient } from '@bunavel/store-kit';
import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelBuildContext } from '../interfaces/channel-build-context.interface';
import type { ChannelResolver } from '../interfaces/channel-resolver.interface';
import type { DatabaseChannelOptions } from '../interfaces/database-channel-options.interface';
import type { DatabaseMessage } from '../interfaces/database-message.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';
import type { Notification } from '../notification';
import { MAX_NAME_LENGTH } from '../notifications.constants';
import type { Notifiable } from '../notifications.types';
import { SqlNotificationStore } from '../store/sql-notification-store';
import { notifiableRef } from '../utils/notifiable-ref';

/**
 * In-app notifications: the notification's `toDatabase()` stored as a row of a SQL table on
 * Bun.sql (Postgres, MySQL or SQLite), keyed by the notifiable's type and id. Read them with
 * `DatabaseNotifications` (list, unread count, mark read, delete).
 */
export class DatabaseChannel implements NotificationChannel<DatabaseMessage> {
  readonly name = 'database';
  /** A row is keyed by the notification's id: inserting it again keeps the first. */
  readonly idempotent = true;

  constructor(
    private readonly options: DatabaseChannelOptions,
    private readonly bound?: SqlNotificationStore,
  ) {}

  /** The store this channel writes to, once bound to an app. */
  get store(): SqlNotificationStore | undefined {
    return this.bound;
  }

  bind(resolve: ChannelResolver): DatabaseChannel {
    if (this.bound) return this;

    const { sql, connection, table, migrate } = this.options;
    const client = resolveSqlClient(
      sql,
      connection,
      sql ? undefined : resolve(SqlModule.token(connection)),
      'notifications database channel',
    );

    return new DatabaseChannel(
      this.options,
      new SqlNotificationStore(client, {
        ...(table === undefined ? {} : { table }),
        ...(migrate === undefined ? {} : { migrate }),
      }),
    );
  }

  async build(
    notification: Notification,
    notifiable: Notifiable,
    context: ChannelBuildContext,
  ): Promise<DatabaseMessage | undefined> {
    const data = await notification.toDatabase?.(notifiable);

    if (data === undefined) return undefined;

    if (typeof data !== 'object' || data === null || Array.isArray(data))
      throw new NotificationChannelError(this.name, 'toDatabase() must return a JSON object', {
        retryable: false,
      });

    if (context.type.length > MAX_NAME_LENGTH)
      throw new NotificationChannelError(
        this.name,
        `the notification type is ${context.type.length} characters; the table holds at most ${MAX_NAME_LENGTH}`,
        { retryable: false },
      );

    const owner = notifiableRef(notifiable, notification);

    return {
      id: context.id,
      type: context.type,
      notifiableType: owner.type,
      notifiableId: owner.id,
      data,
      createdAt: Date.now(),
    };
  }

  deserialize(data: unknown): DatabaseMessage {
    const m = data as Partial<DatabaseMessage> | null;

    if (
      typeof m !== 'object' ||
      m === null ||
      typeof m.id !== 'string' ||
      typeof m.type !== 'string' ||
      typeof m.notifiableType !== 'string' ||
      typeof m.notifiableId !== 'string' ||
      typeof m.data !== 'object' ||
      m.data === null ||
      typeof m.createdAt !== 'number'
    )
      throw new NotificationChannelError(
        this.name,
        'the queued job holds no database notification',
        {
          retryable: false,
        },
      );

    return m as DatabaseMessage;
  }

  async send(message: DatabaseMessage): Promise<{ id: string }> {
    await this.storeOrThrow().insert(message);

    return { id: message.id };
  }

  init(): Promise<void> {
    return this.storeOrThrow().init();
  }

  private storeOrThrow(): SqlNotificationStore {
    if (!this.bound)
      throw new NotificationChannelError(
        this.name,
        'not bound to an app: register it in NotificationsModule',
        {
          retryable: false,
        },
      );

    return this.bound;
  }
}

/** In-app notifications stored with Bun.sql; read them with `DatabaseNotifications`. */
export function databaseChannel(options: DatabaseChannelOptions = {}): DatabaseChannel {
  return new DatabaseChannel(options);
}
