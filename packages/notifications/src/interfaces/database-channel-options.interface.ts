import type { SQL } from 'bun';

export interface DatabaseChannelOptions {
  /** A Bun SQL client. Default: SqlModule's (`connection` names one), else Bun's `sql` (`DATABASE_URL`). */
  sql?: SQL;
  connection?: string;
  /**
   * The table: `name`, or `schema.name` on Postgres. Default `'bunavel_notifications'`. Applied
   * versions go in `<table>_migrations`.
   */
  table?: string;
  /** Create or upgrade the table at boot. Default true unless NODE_ENV=production. */
  migrate?: boolean;
}
