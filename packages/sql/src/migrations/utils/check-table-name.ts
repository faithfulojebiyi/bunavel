import { splitTableName, type SqlDialectName } from '@bunavel/store-kit';

/**
 * The migrations table's name, checked: an identifier, or `schema.name` on Postgres and MySQL
 * (SQLite has no schemas). It is quoted into DDL, so nothing else is let through.
 */
export function checkTableName(table: string, dialect: SqlDialectName): string {
  if (splitTableName(table, dialect === 'sqlite' ? 1 : 2, 63)) return table;

  throw new Error(
    `Migrator: table must be a name of letters, digits and _${dialect === 'sqlite' ? '' : ', or schema.name'} (got ${JSON.stringify(table)})`,
  );
}
