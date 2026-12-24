/** What `Migrator.up()`, `rollback()` and `reset()` did. */
export interface MigrationResult {
  /** The migrations run, in the order they ran. Empty when there was nothing to do. */
  readonly names: readonly string[];
  /**
   * `up()`: the batch it recorded. `rollback()` and `reset()`: the newest batch they rolled
   * back. 0 when nothing ran.
   */
  readonly batch: number;
}
