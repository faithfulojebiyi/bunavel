import type { SQL } from 'bun';
import type { MigrationLockNames } from '../interfaces/migration-lock-names.interface';
import type { SqlDialectName } from '../store-kit.types';

/**
 * Run `fn` on a reserved connection holding a database-wide lock for the session, not for a
 * transaction, so `fn` can open (and commit) transactions of its own while it holds the lock:
 * `pg_advisory_lock(hashtext(postgres))` on Postgres, which waits as long as it takes, and
 * `GET_LOCK(mysql, timeoutSeconds)` on MySQL. Both are released when `fn` settles, and by the
 * server if the connection drops. SQLite has one connection and no session locks: `fn` gets
 * the client as it is, and takes `BEGIN IMMEDIATE` (the one write lock) itself where it needs it.
 * `timeoutOption` names the caller's option for the timeout, for the timeout's message.
 */
export async function withSessionLock<T>(
  sql: SQL,
  dialect: SqlDialectName,
  names: MigrationLockNames,
  fn: (connection: SQL) => Promise<T>,
  { timeoutSeconds = 60, timeoutOption }: { timeoutSeconds?: number; timeoutOption?: string } = {},
): Promise<T> {
  if (dialect === 'sqlite') return fn(sql);

  const c = await sql.reserve();

  try {
    if (dialect === 'postgres') {
      await c`select pg_advisory_lock(hashtext(${names.postgres}))`;

      try {
        return await fn(c);
      } finally {
        await c`select pg_advisory_unlock(hashtext(${names.postgres}))`.catch(() => {});
      }
    }

    const [row] = await c<
      Array<{ ok: number | null }>
    >`select get_lock(${names.mysql}, ${timeoutSeconds}) as ok`;

    // GET_LOCK: 1 when taken, 0 on timeout, NULL on an error (a killed thread, no memory).
    if (row?.ok === null || row?.ok === undefined)
      throw new Error(
        `could not take the migration lock "${names.mysql}": GET_LOCK() returned NULL`,
      );

    if (Number(row.ok) !== 1)
      throw new Error(
        `timed out after ${timeoutSeconds} s waiting for the migration lock "${names.mysql}"` +
          (timeoutOption ? ` (raise ${timeoutOption} to wait longer)` : ''),
      );

    try {
      return await fn(c);
    } finally {
      await c`select release_lock(${names.mysql})`.catch(() => {});
    }
  } finally {
    c.release();
  }
}
