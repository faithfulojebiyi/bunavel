import type { MigrationLockNames } from '@bunavel/store-kit';
import { LOCK_PREFIX } from '../migrations.constants';

/** The lock of the runs recording into `table`; MySQL lock names stop at 64 characters. */
export function lockNames(table: string): MigrationLockNames {
  const name = `${LOCK_PREFIX}${table}`;

  return { postgres: name, mysql: name.slice(0, 64) };
}
