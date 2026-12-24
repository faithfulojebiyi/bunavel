import {
  bigintType,
  createTableTail,
  isCreateRace,
  isSqlDialect,
  MigrationRunner,
  quoteIdentifier,
  siblingTable,
  splitTableName,
  type SqlDialectName,
} from '@bunavel/store-kit';
import type { NotificationTables } from '../interfaces/notification-tables.interface';
import { DEFAULT_TABLE } from '../notifications.constants';

/** `table` is `name`, or `schema.name` on Postgres; at most 50 characters a part. */
export function notificationTables(
  dialect: SqlDialectName,
  table: string = DEFAULT_TABLE,
): NotificationTables {
  const parts = splitTableName(table, dialect === 'postgres' ? 2 : 1, 50);

  if (!parts)
    throw new TypeError(
      `notifications store: table must be letters, digits and _ (at most 50)${dialect === 'postgres' ? ', optionally after "schema."' : ''}, got ${String(table)}`,
    );

  return {
    notifications: table,
    migrations: siblingTable(table, '_migrations'),
    base: parts.at(-1)!,
  };
}

/** The newest schema version. */
export const LATEST_VERSION = 1;

/** The DDL of each version, oldest first; `create ... if not exists` so a rerun is harmless. */
export function migrations(dialect: SqlDialectName, t: NotificationTables): string[][] {
  const q = (name: string) => quoteIdentifier(dialect, name);
  const idx = (suffix: string) => q(`${t.base}${suffix}`);
  const mysql = dialect === 'mysql';
  const id = mysql ? 'varchar(64) collate utf8mb4_bin' : 'varchar(64)';
  const name = mysql ? 'varchar(191) collate utf8mb4_bin' : 'varchar(191)';
  const big = bigintType(dialect);
  const int = dialect === 'sqlite' ? 'integer' : 'int';
  const tail = createTableTail(dialect);
  const keys = mysql
    ? `,\n  key ${idx('_owner_idx')} (notifiable_type, notifiable_id, id),\n  key ${idx('_unread_idx')} (notifiable_type, notifiable_id, read_at)`
    : '';
  const indexes = mysql
    ? []
    : [
        `create index if not exists ${idx('_owner_idx')} on ${q(t.notifications)} (notifiable_type, notifiable_id, id)`,
        `create index if not exists ${idx('_unread_idx')} on ${q(t.notifications)} (notifiable_type, notifiable_id, read_at)`,
      ];

  return [
    [
      `create table if not exists ${q(t.migrations)} (
  version ${int} not null primary key,
  applied_at ${big} not null
)${tail}`,
      `create table if not exists ${q(t.notifications)} (
  id ${id} not null primary key,
  notifiable_type ${name} not null,
  notifiable_id ${name} not null,
  type varchar(191) not null,
  data ${mysql ? 'longtext' : 'text'} not null,
  read_at ${big},
  created_at ${big} not null${keys}
)${tail}`,
      ...indexes,
    ],
  ];
}

/**
 * The schema's migrations. No lock: every statement is `create ... if not exists` and version
 * rows are inserted ignoring conflicts, so instances booting together can all run them; a lost
 * creation race on Postgres is retried. The first version creates the versions table itself.
 */
export function migrationRunner(dialect: SqlDialectName, t: NotificationTables): MigrationRunner {
  return new MigrationRunner({
    dialect,
    table: t.migrations,
    steps: migrations(dialect, t).map((statements, i) => ({ version: i + 1, statements })),
    pending: 'after-latest',
    retry: isCreateRace,
  });
}

/**
 * The DDL of the notifications table for your own migrations: every statement ending in `;`,
 * with the version rows the store checks at boot (`migrate: false`).
 */
export function notificationsSchemaSql(
  dialect: SqlDialectName,
  options: { table?: string } = {},
): string {
  if (!isSqlDialect(dialect))
    throw new TypeError(
      `notificationsSchemaSql: dialect must be postgres, mysql or sqlite, got ${String(dialect)}`,
    );

  return migrationRunner(dialect, notificationTables(dialect, options.table)).script();
}
