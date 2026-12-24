import type { SQL } from 'bun';
import { ensureBusyTimeout, type SqlDialectName } from '@bunavel/store-kit';
import { NotificationSchemaError } from '../errors/notification-schema.error';
import type { NotificationTables } from '../interfaces/notification-tables.interface';
import { errorMessage } from '../utils/error-message';
import { LATEST_VERSION, migrationRunner } from './schema';

/** `error` as a NotificationSchemaError, unless it is one already. */
function schemaError(error: unknown, what: string): NotificationSchemaError {
  if (error instanceof NotificationSchemaError) return error;

  return new NotificationSchemaError(
    `notifications store: ${what} failed: ${errorMessage(error)}`,
    {
      cause: error,
    },
  );
}

/**
 * The applied schema version, 0 when the versions table doesn't exist. Any other error (no
 * permission, a lost connection) is a NotificationSchemaError, never read as version 0.
 */
export async function schemaVersion(
  sql: SQL,
  dialect: SqlDialectName,
  t: NotificationTables,
): Promise<number> {
  try {
    return await migrationRunner(dialect, t).version(sql);
  } catch (error) {
    throw schemaError(error, 'reading the schema version');
  }
}

/** Bring the schema to the latest version, or (with `migrate` off) fail naming what to apply. */
export async function migrateSchema(
  sql: SQL,
  dialect: SqlDialectName,
  t: NotificationTables,
  migrate: boolean,
): Promise<void> {
  if (dialect === 'sqlite') await ensureBusyTimeout(sql);

  const version = await schemaVersion(sql, dialect, t);

  if (version >= LATEST_VERSION) return;

  if (!migrate)
    throw new NotificationSchemaError(
      `notifications store: the schema is at version ${version}, ${LATEST_VERSION} is needed, and migrate is off: ` +
        `apply notificationsSchemaSql('${dialect}') in a migration`,
    );

  try {
    await migrationRunner(dialect, t).run(sql);
  } catch (error) {
    throw schemaError(error, 'migrating');
  }
}
