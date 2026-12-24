import type { NamedMigration } from './named-migration.interface';

/** `new Migrator(sql, options)`. Give `directory` or `migrations`. */
export interface MigratorOptions {
  /**
   * The folder of migration files (`.ts`, `.js`, `.mjs` or `.sql`; its subfolders are not
   * read), relative to the current folder. A file's name without its extension is the
   * migration's name, and migrations run in name order: start the names with a timestamp.
   */
  readonly directory?: string;
  /** The migrations themselves, for an app bundled without its files. They run in name order. */
  readonly migrations?: readonly NamedMigration[];
  /**
   * The table recording applied migrations: `name`, or `schema.name` on Postgres and MySQL.
   * Default `bunavel_migrations`.
   */
  readonly table?: string;
  /** Seconds MySQL waits for another run's lock before failing. Default 60. */
  readonly lockTimeout?: number;
  /** Called after each migration ran, with how long it took. */
  readonly onMigrated?: (name: string, direction: 'up' | 'down', ms: number) => void;
}
