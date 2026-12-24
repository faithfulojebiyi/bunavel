import type { SQL } from 'bun';
import {
  affectedRows,
  detectDialect,
  migrateByDefault,
  outsideAppTransactions,
  ReadyOnce,
  type SqlDialectName,
} from '@bunavel/store-kit';
import type { DatabaseMessage } from '../interfaces/database-message.interface';
import type { DatabaseNotification } from '../interfaces/database-notification.interface';
import type { ListNotificationsOptions } from '../interfaces/list-notifications-options.interface';
import type { NotifiableRef } from '../interfaces/notifiable-ref.interface';
import type { NotificationTables } from '../interfaces/notification-tables.interface';
import type { SqlNotificationStoreOptions } from '../interfaces/sql-notification-store-options.interface';
import { checkIds } from '../utils/check-ids';
import { notificationFromRow } from '../utils/notification-from-row';
import { migrateSchema, schemaVersion } from './migrator';
import { notificationTables } from './schema';

type Row = Record<string, unknown>;

/** Most rows one `list()` returns. */
const MAX_LIMIT = 500;

/**
 * In-app notifications on a Bun SQL client: Postgres, MySQL 8 or SQLite. Rows are keyed by the
 * notification's id (a UUIDv7, so they sort by time); inserting the same id twice keeps the
 * first, so a queued retry doesn't duplicate a row.
 *
 * On SQLite (one connection) each statement runs in a transaction of its own, which waits for
 * one the app has open instead of joining it.
 */
export class SqlNotificationStore {
  readonly dialect: SqlDialectName;
  readonly tables: NotificationTables;
  private readonly migrate: boolean;
  private readonly readiness = new ReadyOnce(() =>
    migrateSchema(this.sql, this.dialect, this.tables, this.migrate),
  );

  constructor(
    readonly sql: SQL,
    options: SqlNotificationStoreOptions = {},
  ) {
    this.dialect = detectDialect(
      sql,
      (adapter) => new TypeError(`notifications store: unsupported Bun.sql adapter "${adapter}"`),
    );
    this.tables = notificationTables(this.dialect, options.table);
    this.migrate = migrateByDefault(options.migrate);
  }

  /** Create or upgrade the table (`migrate`), else check it's current. Once. */
  init(): Promise<void> {
    return this.readiness.ready();
  }

  /** The applied schema version, 0 when the table doesn't exist. */
  version(): Promise<number> {
    return schemaVersion(this.sql, this.dialect, this.tables);
  }

  /** Insert a row, unless one with its id exists. */
  async insert(message: DatabaseMessage): Promise<void> {
    await this.exec(async (sql) => {
      const row = {
        id: message.id,
        notifiable_type: message.notifiableType,
        notifiable_id: message.notifiableId,
        type: message.type,
        data: JSON.stringify(message.data),
        read_at: null,
        created_at: message.createdAt,
      };
      const t = sql(this.tables.notifications);

      if (this.dialect === 'mysql') await sql`insert ignore into ${t} ${sql(row)}`;
      else await sql`insert into ${t} ${sql(row)} on conflict (id) do nothing`;
    });
  }

  /** The notifiable's notifications, newest first. */
  list(
    owner: NotifiableRef,
    options: ListNotificationsOptions = {},
  ): Promise<DatabaseNotification[]> {
    const limit = options.limit ?? 50;

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT)
      throw new TypeError(
        `notifications store: limit must be an integer from 1 to ${MAX_LIMIT}, got ${String(limit)}`,
      );

    if (options.before !== undefined) checkIds(options.before);

    return this.exec(async (sql) => {
      const unread =
        options.unread === true
          ? sql`and read_at is null`
          : options.unread === false
            ? sql`and read_at is not null`
            : sql``;
      const before = options.before === undefined ? sql`` : sql`and id < ${options.before}`;
      const rows = await sql<Row[]>`
        select * from ${sql(this.tables.notifications)}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id} ${unread} ${before}
        order by id desc limit ${limit}`;

      return rows.map(notificationFromRow);
    });
  }

  /** One of the notifiable's notifications. */
  get(owner: NotifiableRef, id: string): Promise<DatabaseNotification | undefined> {
    checkIds(id);

    return this.exec(async (sql) => {
      const [row] = await sql<Row[]>`
        select * from ${sql(this.tables.notifications)}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id} and id = ${id}`;

      return row ? notificationFromRow(row) : undefined;
    });
  }

  /** How many of the notifiable's notifications are unread. */
  unreadCount(owner: NotifiableRef): Promise<number> {
    return this.exec(async (sql) => {
      const [row] = await sql<Array<{ n: unknown }>>`
        select count(*) as n from ${sql(this.tables.notifications)}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id} and read_at is null`;

      return Number(row?.n ?? 0);
    });
  }

  /** Mark these unread notifications (all of them without `ids`) read at `at`. Resolves how many changed. */
  markRead(
    owner: NotifiableRef,
    ids: string | readonly string[] | undefined,
    at = Date.now(),
  ): Promise<number> {
    const list = ids === undefined ? undefined : checkIds(ids);

    if (list?.length === 0) return Promise.resolve(0);

    return this.exec(async (sql) => {
      const only = list === undefined ? sql`` : sql`and id in ${sql(list)}`;
      const result = await sql`
        update ${sql(this.tables.notifications)} set read_at = ${at}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id} and read_at is null ${only}`;

      return affectedRows(result);
    });
  }

  /** Mark these read notifications unread again. Resolves how many changed. */
  markUnread(owner: NotifiableRef, ids: string | readonly string[]): Promise<number> {
    const list = checkIds(ids);

    if (list.length === 0) return Promise.resolve(0);

    return this.exec(async (sql) => {
      const result = await sql`
        update ${sql(this.tables.notifications)} set read_at = ${null}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id}
          and read_at is not null and id in ${sql(list)}`;

      return affectedRows(result);
    });
  }

  /** Delete these notifications (all of the notifiable's without `ids`). Resolves how many went. */
  delete(owner: NotifiableRef, ids?: string | readonly string[]): Promise<number> {
    const list = ids === undefined ? undefined : checkIds(ids);

    if (list?.length === 0) return Promise.resolve(0);

    return this.exec(async (sql) => {
      const only = list === undefined ? sql`` : sql`and id in ${sql(list)}`;
      const result = await sql`
        delete from ${sql(this.tables.notifications)}
        where notifiable_type = ${owner.type} and notifiable_id = ${owner.id} ${only}`;

      return affectedRows(result);
    });
  }

  /** Runs `fn` once the schema is ready, outside the app's transactions. */
  private async exec<T>(fn: (sql: SQL) => Promise<T>): Promise<T> {
    await this.init();

    return outsideAppTransactions(this.sql, this.dialect, fn);
  }
}
