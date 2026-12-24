/** A `.sql` migration, read: its sections and whether it runs in a transaction. */
export interface SqlMigrationText {
  readonly up: string;
  readonly down: string | undefined;
  /** False when the file has a `-- transaction: false` line. */
  readonly transaction: boolean;
}
