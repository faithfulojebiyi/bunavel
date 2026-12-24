/** The table recording applied migrations when `table` isn't given. */
export const DEFAULT_MIGRATIONS_TABLE = 'bunavel_migrations';

/** Migration files: scripts and plain SQL, in the folder itself (not its subfolders). */
export const MIGRATION_FILES = '*.{ts,mts,js,mjs,sql}';

/** Seed files, in the folder itself. */
export const SEEDER_FILES = '*.seeder.{ts,mts,js,mjs}';

/**
 * File names next to migrations that are never migrations: type declarations, tests, and an
 * `index` file (a list of the migrations for a bundled app).
 */
export const NOT_A_MIGRATION = /^index\.[cm]?[jt]s$|\.(d|spec|test)\.[cm]?[jt]s$/;

/** A seeder's name: its file name without this. */
export const SEEDER_SUFFIX = /\.seeder\.[cm]?[jt]s$/;

/** A migration's name: its file name without this. */
export const MIGRATION_EXTENSION = /\.([cm]?[jt]s|sql)$/;

/**
 * The lines splitting a `.sql` migration: exactly `-- up` or `-- down`, lowercase, from the
 * first column, with nothing after but spaces or tabs (the line already split from its CR).
 */
export const SQL_SECTION = /^-- (up|down)[ \t]*$/;

/** Almost a section line (`-- Down`, `--down`, indented): refused, never read as a comment. */
export const SQL_NEAR_SECTION = /^\s*--\s*(up|down)\s*$/i;

/** The header line of a `.sql` migration that runs it outside a transaction, as strict. */
export const SQL_NO_TRANSACTION = /^-- transaction: false[ \t]*$/;

/**
 * Almost the directive (`-- transaction:false`, `-- Transaction: off`, indented, or `: true`):
 * refused. Other comments that start with "transaction:" are comments.
 */
export const SQL_NEAR_NO_TRANSACTION =
  /^\s*--\s*transaction\s*:\s*(false|true|off|on|no|yes|0|1)\s*$/i;

/** Prefix of the database-wide lock a run takes (with the table's name). */
export const LOCK_PREFIX = 'bunavel_migrations:';
