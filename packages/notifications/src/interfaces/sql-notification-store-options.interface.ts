export interface SqlNotificationStoreOptions {
  /** `name`, or `schema.name` on Postgres. Default `'bunavel_notifications'`. */
  table?: string;
  /** Create or upgrade the table in `init()`. Default true unless NODE_ENV=production. */
  migrate?: boolean;
}
