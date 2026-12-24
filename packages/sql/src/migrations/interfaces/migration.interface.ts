import type { SQL } from 'bun';

/**
 * One migration, as a migration file exports it: `up()` and, for rollbacks, `down()`, as named
 * exports or the fields of a default export.
 */
export interface Migration {
  /** Applies the change. `sql` is the transaction it runs in (see `transaction`). */
  up(sql: SQL): Promise<unknown> | unknown;
  /** Undoes `up()`. A migration without one can't be rolled back. */
  down?(sql: SQL): Promise<unknown> | unknown;
  /**
   * Run in a transaction of its own, with the row recording it. Default true. Set false for
   * statements a transaction refuses: Postgres `create index concurrently`, SQLite
   * `pragma foreign_keys = off` or `vacuum`.
   */
  transaction?: boolean;
}
