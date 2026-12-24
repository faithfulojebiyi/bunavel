/** @internal The tables of one database store, checked. */
export interface NotificationTables {
  readonly notifications: string;
  readonly migrations: string;
  /** The table's own name, without a schema: the prefix of its index names. */
  readonly base: string;
}
