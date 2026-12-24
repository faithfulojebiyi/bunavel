import type { SQL } from 'bun';
import type { MigrationLockNames } from '../interfaces/migration-lock-names.interface';
import type { SqlDialectName } from '../store-kit.types';
import { withSessionLock } from './with-session-lock';

/**
 * Run `fn` under a database-wide lock, so instances booting together migrate once: an advisory
 * lock held for a transaction on Postgres, `GET_LOCK()` (60 s) on a reserved connection on
 * MySQL (whose DDL commits at once anyway), and `BEGIN IMMEDIATE` (the one write lock) on
 * SQLite. `fn` gets the connection holding the lock.
 */
export async function withMigrationLock<T>(
  sql: SQL,
  dialect: SqlDialectName,
  names: MigrationLockNames,
  fn: (tx: SQL) => Promise<T>,
): Promise<T> {
  if (dialect === 'sqlite') return sql.begin('immediate', (tx) => fn(tx)) as Promise<T>;

  if (dialect === 'postgres')
    return sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${names.postgres}))`;

      return fn(tx);
    }) as Promise<T>;

  // MySQL: DDL commits at once, so a session lock on a reserved connection is all there is.
  return withSessionLock(sql, dialect, names, fn);
}
