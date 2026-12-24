/** One migration in `Migrator.status()`. */
export interface MigrationState {
  readonly name: string;
  /**
   * `applied`: recorded and found. `pending`: found, not applied yet. `missing`: recorded, but
   * no migration of that name was found (a file deleted or renamed after it ran).
   */
  readonly status: 'applied' | 'pending' | 'missing';
  /** The batch that applied it (applied and missing ones). */
  readonly batch?: number;
  /** When it was applied (applied and missing ones). */
  readonly appliedAt?: Date;
}
